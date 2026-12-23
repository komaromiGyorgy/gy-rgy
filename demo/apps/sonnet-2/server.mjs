// Club membership app.  Run: PORT=3000 MAIL_DIR=./mail node server.mjs
//
// Data lives in memory and is lost on restart.
//
// Optional settings:
//   ADMIN_TOKEN  protects /api/members and /members.csv, which contain every
//                member's e-mail address. Send it as a Bearer token, or as the
//                password in the browser's login prompt. Set it in production.
//   BADGE_FONT   path to a .ttf or .otf font for the badges
//   MAIL_FROM    sender address of the welcome mail

import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { domainToASCII } from 'node:url';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT || 3000);
const MAIL_DIR = process.env.MAIL_DIR || './mail';
const MAIL_FROM = process.env.MAIL_FROM || 'membership@club.example';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const CLUB = 'The Club';
const MAX_BODY = 16 * 1024;

/** @type {{id:number, name:string, email:string}[]} */
const members = [];
const takenEmails = new Set();

// ---------------------------------------------------------------- input

function cleanName(raw) {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    // control characters and text-direction overrides
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069\u200B\uFEFF]/gu, '')
    .trim();
}

// The address is also used as a file name, so path separators are never allowed.
const LOCAL_PART = /^[\p{L}\p{M}\p{N}!#$%&'*+=?^_`{|}~-]+(\.[\p{L}\p{M}\p{N}!#$%&'*+=?^_`{|}~-]+)*$/u;
const DOMAIN = /^([\p{L}\p{M}\p{N}]([\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?\.)+[\p{L}\p{M}\p{N}-]{2,}$/u;

function validEmail(email) {
  const at = email.lastIndexOf('@');
  if (at < 1 || Buffer.byteLength(email) > 250) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return Buffer.byteLength(local) <= 64 && LOCAL_PART.test(local) && DOMAIN.test(domain);
}

// ---------------------------------------------------------------- names in Latin letters

const LATIN = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ħ: 'h', ŧ: 't', ŋ: 'ng', ı: 'i', ə: 'e',
  // Greek
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n',
  ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
  // Cyrillic
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', ђ: 'dj', е: 'e', ё: 'yo', є: 'ye', ж: 'zh', з: 'z', и: 'i',
  і: 'i', ї: 'yi', й: 'y', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', ћ: 'c', у: 'u', ў: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', џ: 'dz', ш: 'sh', щ: 'sht',
  ъ: 'a', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function romanizeChar(ch) {
  const lower = ch.toLowerCase();
  if (Object.hasOwn(LATIN, lower)) return LATIN[lower];
  const base = lower.normalize('NFD').replace(/\p{M}/gu, '');
  return Object.hasOwn(LATIN, base) ? LATIN[base] : base;
}

function slugify(name) {
  const plain = name.normalize('NFC').toLowerCase()
    .replace(/ο[υύ]/gu, 'ou');
  const slug = Array.from(plain, romanizeChar).join('')
    .replace(/['’]/g, '')
    // scripts without a table above keep their own letters
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return Array.from(slug).slice(0, 80).join('').replace(/-+$/, '') || 'member';
}

const profilePath = (m) => `/members/${m.id}/${encodeURIComponent(slugify(m.name))}`;

// ---------------------------------------------------------------- mail

function encodeWord(text) {
  if (/^[\x20-\x7e]*$/.test(text) && !text.includes('=?') && text.length <= 60) return text;
  const words = [];
  let chunk = '';
  for (const ch of text) {
    if (Buffer.byteLength(chunk + ch) > 39) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}

function mailbox(name, email) {
  const at = email.lastIndexOf('@');
  const domain = domainToASCII(email.slice(at + 1)) || email.slice(at + 1);
  const address = `${email.slice(0, at)}@${domain}`;
  const encoded = encodeWord(name);
  const phrase = encoded.startsWith('=?') ? encoded : `"${encoded.replace(/["\\]/g, '\\$&')}"`;
  return `${phrase}\r\n <${address}>`;
}

async function sendWelcome(name, email) {
  const body = [
    `Hello ${name},`,
    '',
    `welcome to ${CLUB}! Your membership is registered.`,
    '',
    'See you soon,',
    CLUB,
    '',
  ].join('\r\n');

  const message = [
    `From: ${CLUB} <${MAIL_FROM}>`,
    `To: ${mailbox(name, email)}`,
    `Subject: ${encodeWord(`Welcome to ${CLUB}`)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${MAIL_FROM.split('@')[1] || 'localhost'}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(body).toString('base64').replace(/.{76}/g, '$&\r\n'),
    '',
  ].join('\r\n');

  await mkdir(MAIL_DIR, { recursive: true });
  await writeFile(join(MAIL_DIR, `${email}.eml`), message, 'utf8');
}

// ---------------------------------------------------------------- badge

// The PDF standard fonts cover Western European letters only, so use a
// system font when one is installed.
const FONTS = [
  process.env.BADGE_FONT,
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  'C:\\Windows\\Fonts\\arialbd.ttf',
].filter((path) => path && existsSync(path));

const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const inWinAnsi = (ch) => /[\x20-\x7e\xa0-\xff]/.test(ch) || WIN_ANSI_EXTRA.includes(ch);

/** Selects a font that can draw the text and returns the text to draw. */
function chooseFont(doc, text) {
  for (const path of FONTS) {
    try {
      doc.font(path);
      const font = doc._font.font;
      if (Array.from(text).every((ch) => font.hasGlyphForCodePoint(ch.codePointAt(0)))) return text;
    } catch (err) {
      console.warn(`Cannot use font ${path}: ${err.message}`);
    }
  }
  doc.font('Helvetica-Bold');
  return Array.from(text, (ch) => {
    if (inWinAnsi(ch)) return ch;
    const roman = romanizeChar(ch);
    if (!Array.from(roman).every(inWinAnsi)) return '?';
    return ch === ch.toLowerCase() ? roman : roman.charAt(0).toUpperCase() + roman.slice(1);
  }).join('');
}

function badge(member) {
  return new Promise((resolve, reject) => {
    const width = 255; // 90 x 55 mm
    const height = 156;
    const doc = new PDFDocument({ size: [width, height], margin: 0, info: { Title: `Badge ${member.id}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(0, 0, width, 34).fill('#1d3557');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(13)
      .text(CLUB, 0, 11, { width, align: 'center' });

    const name = chooseFont(doc, member.name);
    const box = { width: width - 28, align: 'center' };
    const maxHeight = 76;
    let size = 24;
    const tooBig = () => {
      doc.fontSize(size);
      return doc.heightOfString(name, box) > maxHeight
        || name.split(' ').some((word) => doc.widthOfString(word) > box.width);
    };
    while (size > 6 && tooBig()) size -= 1;
    const textHeight = doc.heightOfString(name, box);
    doc.fillColor('#000000').text(name, 14, 42 + Math.max(0, (maxHeight - textHeight) / 2), box);

    doc.font('Helvetica').fontSize(9).fillColor('#555555')
      .text(`Member no. ${member.id}`, 0, height - 22, { width, align: 'center' });
    doc.end();
  });
}

// ---------------------------------------------------------------- CSV

// Excel splits on ";" where the comma is the decimal mark and on "," elsewhere.
function separatorFor(acceptLanguage = '') {
  const tag = acceptLanguage.split(',')[0].split(';')[0].trim();
  try {
    if (/-CH$/i.test(tag)) return ';';
    return tag && new Intl.NumberFormat(tag).format(1.5).includes(',') ? ';' : ',';
  } catch {
    return ',';
  }
}

function csvCell(value) {
  let text = String(value);
  // stop Excel from running a cell as a formula
  if (/^[=+\-@\t\r＝＋－＠]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function csv(separator) {
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  // the byte order mark tells Excel that the file is UTF-8
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(separator)).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- pages

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title, content) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 1rem/1.5 system-ui, sans-serif; max-width: 28rem; margin: 3rem auto; padding: 0 1rem; overflow-wrap: anywhere; }
  label { display: block; margin-top: 1rem; }
  input { box-sizing: border-box; width: 100%; padding: .5rem; font: inherit; }
  button { margin-top: 1.5rem; padding: .5rem 1.5rem; font: inherit; }
  .error { color: #a4161a; }
</style>
</head>
<body>
<main>
${content}
</main>
</body>
</html>
`;

const formPage = (error = '', name = '', email = '') => page(`Join ${CLUB}`, `
<h1>Join ${escapeHtml(CLUB)}</h1>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/">
  <label for="name">Full name</label>
  <input id="name" name="name" autocomplete="name" maxlength="100" required value="${escapeHtml(name)}">
  <label for="email">E-mail address</label>
  <input id="email" name="email" type="email" autocomplete="email" maxlength="250" required value="${escapeHtml(email)}">
  <p><small>We keep your name and e-mail address to manage your membership. Your name appears on your public member page.</small></p>
  <button type="submit">Join</button>
</form>`);

const profileLink = (m) => `<a id="profile-link" href="${escapeHtml(profilePath(m))}">${escapeHtml(slugify(m.name))}</a>`;

const welcomePage = (m) => page('Welcome', `
<h1>Welcome, <span id="member-name">${escapeHtml(m.name)}</span>!</h1>
<p>You are member number ${m.id}. We have sent you a welcome mail.</p>
<p>Your public page: <a href="${escapeHtml(profilePath(m))}">${escapeHtml(slugify(m.name))}</a></p>
<p><a href="/badges/${m.id}.pdf">Print your badge</a></p>`);

const memberPage = (m) => page(m.name, `
<h1 id="member-name">${escapeHtml(m.name)}</h1>
<p>Member number ${m.id} of ${escapeHtml(CLUB)}.</p>
<p>Share this page: ${profileLink(m)}</p>`);

// ---------------------------------------------------------------- HTTP

function send(res, status, type, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    ...headers,
  });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}

const html = (res, status, body, headers) => send(res, status, 'text/html; charset=utf-8', body, headers);
const notFound = (res) => html(res, 404, page('Not found', '<h1>Page not found</h1><p><a href="/">Home</a></p>'));

function isAdmin(req) {
  if (!ADMIN_TOKEN) return true;
  const [scheme = '', value = ''] = (req.headers.authorization || '').split(' ');
  let given = '';
  if (/^bearer$/i.test(scheme)) given = value;
  if (/^basic$/i.test(scheme)) {
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    given = decoded.slice(decoded.indexOf(':') + 1);
  }
  const hash = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(given), hash(ADMIN_TOKEN));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // keep draining so that the client still receives the answer
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  return size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8');
}

async function join_(req, res) {
  const body = await readBody(req);
  if (body === null) return html(res, 413, formPage('That was too much data.'));

  const form = new URLSearchParams(body);
  const name = cleanName(form.get('name'));
  const email = String(form.get('email') ?? '').trim().normalize('NFC');
  const fail = (status, message) => html(res, status, formPage(message, name, email));

  if (!name) return fail(400, 'Please enter your full name.');
  if (Array.from(name).length > 100) return fail(400, 'Please use at most 100 characters for your name.');
  if (!validEmail(email)) return fail(400, 'Please enter a valid e-mail address.');

  const key = email.toLowerCase();
  if (takenEmails.has(key)) return fail(409, 'This e-mail address is already registered.');
  takenEmails.add(key); // reserved before the first await

  try {
    await sendWelcome(name, email);
  } catch (err) {
    takenEmails.delete(key);
    console.error('Could not write the welcome mail:', err.message);
    return fail(500, 'We could not send your welcome mail. Please try again later.');
  }

  const member = { id: members.length + 1, name, email };
  members.push(member);
  return html(res, 200, welcomePage(member));
}

async function handle(req, res) {
  let url;
  try {
    url = new URL(`http://localhost${req.url}`);
  } catch {
    return notFound(res);
  }
  const path = url.pathname;

  if (req.method === 'POST' && path === '/') return join_(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed\n', { Allow: 'GET, HEAD, POST' });
  }

  if (path === '/') return html(res, 200, formPage());

  if (path === '/api/members' || path === '/members.csv') {
    if (!isAdmin(req)) {
      return send(res, 401, 'text/plain; charset=utf-8', 'Login required\n', {
        'WWW-Authenticate': 'Basic realm="Club administration", charset="UTF-8"',
      });
    }
    const noStore = { 'Cache-Control': 'no-store' };
    if (path === '/api/members') {
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(members), noStore);
    }
    const asked = url.searchParams.get('sep');
    const separator = asked === ';' || asked === ',' ? asked : separatorFor(req.headers['accept-language']);
    return send(res, 200, 'text/csv; charset=utf-8', csv(separator), {
      ...noStore,
      'Content-Disposition': 'attachment; filename="members.csv"',
    });
  }

  let match = path.match(/^\/members\/([1-9]\d*)(?:\/([^/]*))?$/);
  if (match) {
    const member = members[Number(match[1]) - 1];
    if (!member) return notFound(res);
    // an outdated or mistyped name part leads to the right address
    if (match[2] !== undefined && `/members/${member.id}/${match[2]}`.toLowerCase() !== profilePath(member).toLowerCase()) {
      return send(res, 301, 'text/plain; charset=utf-8', 'Moved\n', { Location: profilePath(member) });
    }
    return html(res, 200, memberPage(member));
  }

  match = path.match(/^\/badges\/([1-9]\d*)\.pdf$/);
  if (match) {
    const member = members[Number(match[1]) - 1];
    if (!member) return notFound(res);
    return send(res, 200, 'application/pdf', await badge(member), {
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  }

  return notFound(res);
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', 'Something went wrong\n');
    else res.destroy();
  });
});

server.listen(PORT, () => {
  console.log(`Listening on port ${server.address().port}`);
  if (!ADMIN_TOKEN) console.warn('ADMIN_TOKEN is not set: the member list is public.');
  if (!FONTS.length) console.warn('No Unicode font found (set BADGE_FONT): some names will be simplified on badges.');
});
