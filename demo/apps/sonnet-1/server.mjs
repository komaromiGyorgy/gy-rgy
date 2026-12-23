// Club membership app.  Run:  PORT=3000 MAIL_DIR=./mail node server.mjs
//
// Optional environment variables:
//   ADMIN_TOKEN  protects /api/members and /members.csv (HTTP Basic auth, any user name,
//                the token as password). SET THIS IN PRODUCTION: both list every e-mail address.
//   BASE_URL     public address, e.g. https://club.example (adds the page link to the mail)
//   MAIL_FROM    sender address
//   BADGE_FONT   path to a .ttf font for the badges
//
// Members are kept in memory and are lost on restart.

import http from 'node:http';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT || 3000);
const MAIL_DIR = process.env.MAIL_DIR || './mail';
const MAIL_FROM = process.env.MAIL_FROM || 'welcome@club.example';
const BASE_URL = (process.env.BASE_URL || '').replace(/\/+$/, '');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const CLUB = 'The Club';

mkdirSync(MAIL_DIR, { recursive: true });

/** @type {{id:number, name:string, email:string, slug:string}[]} */
const members = [];
const emails = new Set();

// ---------- validation ----------

function cleanName(raw) {
  // Drops control and invisible direction characters, keeps every script.
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .replace(/[\p{Cc}\p{Cs}\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '')
    .trim();
}

// The address is also used as a file name, so path separators are never allowed.
const LOCAL = /^[\p{L}\p{M}\p{N}!#$%&'*+=?^_`{|}~-]+(\.[\p{L}\p{M}\p{N}!#$%&'*+=?^_`{|}~-]+)*$/u;
const DOMAIN = /^([\p{L}\p{M}\p{N}]([\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?\.)+[\p{L}\p{M}\p{N}-]{2,}$/u;

function validEmail(email) {
  const at = email.lastIndexOf('@');
  if (at < 1 || Buffer.byteLength(email) > 250) return false;
  return LOCAL.test(email.slice(0, at)) && DOMAIN.test(email.slice(at + 1));
}

// ---------- readable addresses ----------

const TRANSLIT = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ħ: 'h', ı: 'i', ŋ: 'ng', ə: 'e',
  // Greek
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm',
  ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
  // Cyrillic
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', ђ: 'dj', е: 'e', ё: 'yo', є: 'ye', ж: 'zh', з: 'z',
  и: 'i', і: 'i', ї: 'yi', й: 'y', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ў: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', џ: 'dz',
  ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function slugify(name) {
  let out = '';
  for (const ch of name.toLowerCase().normalize('NFC')) {
    if (Object.hasOwn(TRANSLIT, ch)) { out += TRANSLIT[ch]; continue; }
    for (const base of ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')) {
      out += Object.hasOwn(TRANSLIT, base) ? TRANSLIT[base] : base;
    }
  }
  return out
    .normalize('NFC')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'member';
}

const profilePath = (m) => `/members/${m.id}/${encodeURIComponent(m.slug)}`;

// ---------- mail ----------

function encodedWords(text) {
  if (/^[\x20-\x7e]*$/.test(text) && !text.includes('=?') && text.length <= 60) return text;
  const words = [];
  let chunk = '';
  for (const ch of text) {
    if (Buffer.byteLength(chunk + ch) > 42) { words.push(chunk); chunk = ''; }
    chunk += ch;
  }
  words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}

function mailbox(name, address) {
  const encoded = encodedWords(name);
  const display = encoded.startsWith('=?') ? encoded : `"${name.replace(/["\\]/g, '\\$&')}"`;
  return `${display}\r\n <${address}>`;
}

function sendWelcomeMail(member) {
  const text = [
    `Hello ${member.name},`,
    '',
    `welcome to ${CLUB}! Your member number is ${member.id}.`,
    ...(BASE_URL ? ['', `Your member page: ${BASE_URL}${profilePath(member)}`] : []),
    '',
    'See you soon',
    CLUB,
    '',
  ].join('\r\n');

  const message = [
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `From: ${mailbox(CLUB, MAIL_FROM)}`,
    `To: ${mailbox(member.name, member.email)}`,
    `Subject: ${encodedWords(`Welcome to ${CLUB}`)}`,
    `Message-ID: <${randomUUID()}@${MAIL_FROM.split('@')[1] || 'club.example'}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n'),
    '',
  ].join('\r\n');

  writeFileSync(join(MAIL_DIR, `${member.email}.eml`), message);
}

// ---------- CSV ----------

// UTF-16LE with BOM and tabs: Excel splits the columns and shows accents, Greek and
// Cyrillic correctly on double-click, whatever the list separator of the computer is.
function membersCsv() {
  const cell = (value) => {
    let s = String(value);
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // no formula injection
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  return Buffer.from('\uFEFF' + rows.map((r) => r.map(cell).join('\t') + '\r\n').join(''), 'utf16le');
}

// ---------- badge ----------

// The built-in PDF fonts only cover Western European letters, so use a system font.
const FONTS = [
  process.env.BADGE_FONT,
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  '/usr/share/fonts/noto/NotoSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/Library/Fonts/Arial Unicode.ttf',
  'C:\\Windows\\Fonts\\arialbd.ttf',
].filter((path) => path && existsSync(path));

if (!FONTS.length) console.warn('No Unicode font found. Set BADGE_FONT, or some names will print without accents.');

function chooseFont(doc, text) {
  for (const path of FONTS) {
    try {
      doc.font(path);
      if ([...text].every((c) => doc._font.font.hasGlyphForCodePoint(c.codePointAt(0)))) return text;
    } catch (err) {
      console.warn(`Cannot use font ${path}: ${err.message}`);
    }
  }
  doc.font('Helvetica-Bold');
  // Helvetica cannot draw everything: fall back to a Latin spelling rather than garbage.
  if (/^[\x20-\x7e\u00a0-\u00ff]*$/.test(text)) return text;
  return slugify(text).split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function badgePdf(member) {
  return new Promise((resolve, reject) => {
    const width = 255; // 90 mm
    const height = 156; // 55 mm
    const doc = new PDFDocument({ size: [width, height], margin: 0, info: { Title: `Badge ${member.id}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(4, 4, width - 8, height - 8).lineWidth(1).stroke('#1d3557');
    const heading = chooseFont(doc, CLUB);
    doc.fontSize(12).fillColor('#1d3557').text(heading, 12, 18, { width: width - 24, align: 'center' });

    const name = chooseFont(doc, member.name);
    const box = { width: width - 28, align: 'center' };
    let size = 28;
    const tooBig = () =>
      doc.fontSize(size).heightOfString(name, box) > 70 ||
      name.split(/[ -]/).some((word) => doc.widthOfString(word) > box.width);
    while (size > 6 && tooBig()) size -= 1;
    const top = 45 + (70 - doc.heightOfString(name, box)) / 2;
    doc.fillColor('black').text(name, 14, top, box);

    doc.fontSize(10).fillColor('#555555')
      .text(`No. ${member.id}`, 12, height - 26, { width: width - 24, align: 'center' });
    doc.end();
  });
}

// ---------- HTML ----------

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font:1.05rem/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;overflow-wrap:anywhere}
label{display:block;margin-top:1rem}
input{box-sizing:border-box;width:100%;padding:.5rem;font:inherit}
button{margin-top:1.25rem;padding:.6rem 1.4rem;font:inherit}
.error{color:#a40000}
</style>
</head>
<body>
${body}
</body>
</html>`;

const formPage = (error = '', name = '', email = '') => page(`Join ${CLUB}`, `<h1>Join ${CLUB}</h1>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/members">
<label for="name">Full name</label>
<input id="name" name="name" autocomplete="name" maxlength="100" required value="${escapeHtml(name)}">
<label for="email">E-mail address</label>
<input id="email" name="email" type="email" autocomplete="email" maxlength="250" required value="${escapeHtml(email)}">
<p><small>We store your name and e-mail address to manage your membership. Your name appears on your public member page.</small></p>
<button type="submit">Join</button>
</form>`);

const welcomePage = (m) => page('Welcome', `<h1>Welcome, <span id="member-name">${escapeHtml(m.name)}</span>!</h1>
<p>You are member number ${m.id}. We have sent you a welcome mail.</p>
<p><a href="/members/${m.id}">Your member page</a> · <a href="/badges/${m.id}.pdf">Your badge (PDF)</a></p>`);

const profilePage = (m) => page(m.name, `<h1>${escapeHtml(m.name)}</h1>
<p>Member number ${m.id} of ${CLUB}</p>
<p>Share this page: <a id="profile-link" href="${escapeHtml(profilePath(m))}">${escapeHtml(m.slug)}</a></p>`);

// ---------- HTTP ----------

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
const redirect = (res, location, status = 303) => send(res, status, 'text/plain', '', { Location: location });

function readBody(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
    });
    req.on('end', () =>
      size > limit
        ? reject(Object.assign(new Error('Request too large'), { status: 413 }))
        : resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function isAdmin(req) {
  if (!ADMIN_TOKEN) return true;
  const [scheme, value = ''] = (req.headers.authorization || '').split(' ');
  if (scheme?.toLowerCase() !== 'basic') return false;
  const decoded = Buffer.from(value, 'base64').toString('utf8');
  const hash = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(decoded.slice(decoded.indexOf(':') + 1)), hash(ADMIN_TOKEN));
}

async function join_(req, res) {
  const form = new URLSearchParams(await readBody(req));
  const name = cleanName(form.get('name'));
  const email = String(form.get('email') ?? '').trim().normalize('NFC');

  if (!/\p{L}/u.test(name) || [...name].length > 100) {
    return html(res, 400, formPage('Please enter your full name (at most 100 characters).', name, email));
  }
  if (!validEmail(email)) {
    return html(res, 400, formPage('Please enter a valid e-mail address.', name, email));
  }
  if (emails.has(email.toLowerCase())) {
    return html(res, 409, formPage('This e-mail address is already registered.', name, email));
  }

  // Everything from here to the redirect is synchronous, so ids and addresses cannot collide.
  const member = { id: members.length + 1, name, email, slug: slugify(name) };
  sendWelcomeMail(member); // if this fails, nothing is stored and the person can try again
  members.push(member);
  emails.add(email.toLowerCase());
  redirect(res, `/welcome/${member.id}`);
}

async function handle(req, res) {
  const { pathname } = new URL(`http://localhost${req.url}`);
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const find = (id) => members[Number(id) - 1];
  let match;

  if (method === 'POST' && pathname === '/members') return join_(req, res);
  if (method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed', { Allow: 'GET, HEAD, POST' });

  if (pathname === '/') return html(res, 200, formPage());

  if (pathname === '/api/members' || pathname === '/members.csv') {
    if (!isAdmin(req)) {
      return send(res, 401, 'text/plain', 'Login required', { 'WWW-Authenticate': 'Basic realm="Members", charset="UTF-8"' });
    }
    if (pathname === '/api/members') {
      const list = members.map(({ id, name, email }) => ({ id, name, email }));
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(list), { 'Cache-Control': 'no-store' });
    }
    return send(res, 200, 'text/csv; charset=utf-16le', membersCsv(), {
      'Content-Disposition': 'attachment; filename="members.csv"',
      'Cache-Control': 'no-store',
    });
  }

  if ((match = pathname.match(/^\/welcome\/([1-9]\d*)$/)) && find(match[1])) {
    return html(res, 200, welcomePage(find(match[1])));
  }

  if ((match = pathname.match(/^\/members\/([1-9]\d*)(\/[^/]*)?$/)) && find(match[1])) {
    const member = find(match[1]);
    if (match[2] && pathname !== profilePath(member)) return redirect(res, profilePath(member), 301);
    return html(res, 200, profilePage(member));
  }

  if ((match = pathname.match(/^\/badges\/([1-9]\d*)\.pdf$/)) && find(match[1])) {
    return send(res, 200, 'application/pdf', await badgePdf(find(match[1])), {
      'Content-Disposition': `inline; filename="badge-${match[1]}.pdf"`,
    });
  }

  return notFound(res);
}

http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (!err.status) console.error(err);
    if (res.headersSent) return res.destroy();
    const message = err.status === 413 ? 'The request is too large.' : 'Something went wrong. Please try again.';
    html(res, err.status || 500, page('Error', `<h1>${message}</h1><p><a href="/">Back</a></p>`));
  });
}).listen(PORT, () => console.log(`Listening on port ${PORT}`));
