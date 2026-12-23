// Club membership app. Run: PORT=3000 MAIL_DIR=./mail node server.mjs
//
// Optional environment variables:
//   ADMIN_TOKEN  protects /api/members and /members.csv (any user name, token as password).
//                Without it both lists, including e-mail addresses, are PUBLIC. Set it in production.
//   BADGE_FONT   path to a .ttf/.otf font for the badges, if no suitable system font is found.
//
// Data is kept in memory only and is lost on restart.
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT || 3000);
const MAIL_DIR = process.env.MAIL_DIR || './mail';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const FROM = 'club@example.org';
const MAX_BODY = 10_000;

const members = [];            // members[i].id === i + 1
const bySlug = new Map();
const emails = new Set();      // lower-cased, includes registrations in progress

// ---------- text helpers ----------

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TRANSLIT = {
  // Latin letters that do not decompose
  'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ł': 'l', 'ħ': 'h', 'ı': 'i', 'ŋ': 'ng', 'ə': 'e',
  // Greek
  'α': 'a', 'β': 'v', 'γ': 'g', 'δ': 'd', 'ε': 'e', 'ζ': 'z', 'η': 'i', 'θ': 'th', 'ι': 'i', 'κ': 'k', 'λ': 'l', 'μ': 'm',
  'ν': 'n', 'ξ': 'x', 'ο': 'o', 'π': 'p', 'ρ': 'r', 'σ': 's', 'ς': 's', 'τ': 't', 'υ': 'y', 'φ': 'f', 'χ': 'ch', 'ψ': 'ps', 'ω': 'o',
  // Cyrillic
  'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'ґ': 'g', 'д': 'd', 'ђ': 'dj', 'е': 'e', 'є': 'ye', 'ж': 'zh', 'з': 'z', 'и': 'i',
  'і': 'i', 'ј': 'j', 'к': 'k', 'л': 'l', 'љ': 'lj', 'м': 'm', 'н': 'n', 'њ': 'nj', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's',
  'т': 't', 'ћ': 'c', 'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'ts', 'ч': 'ch', 'џ': 'dz', 'ш': 'sh', 'щ': 'sht', 'ъ': 'a',
  'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
};

function slugify(name) {
  let out = '';
  for (const ch of name.toLowerCase()) {
    if (Object.hasOwn(TRANSLIT, ch)) { out += TRANSLIT[ch]; continue; }
    const base = ch.normalize('NFD');
    // Strip accents from Latin, Greek and Cyrillic; keep other scripts intact.
    if (/^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u.test(base)) {
      const plain = base.replace(/\p{M}/gu, '');
      out += TRANSLIT[plain] ?? plain;
    } else {
      out += ch;
    }
  }
  return out
    .replace(/['’ʼ]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'member';
}

function uniqueSlug(name) {
  let base = slugify(name);
  if (/^\d+$/.test(base)) base = `member-${base}`; // numbers are reserved for ids
  let slug = base;
  for (let n = 2; bySlug.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

const cleanName = (s) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

function validate(name, email) {
  if (!name) return 'Please enter your full name.';
  if ([...name].length > 100) return 'The name is too long (100 characters at most).';
  if (/[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u.test(name) || !/\p{L}/u.test(name)) return 'Please enter a valid name.';
  // No path separators or header syntax: the address also names the mail file.
  const part = '[^\\s@<>()\\[\\]\\\\/,;:"\\p{C}]';
  if (Buffer.byteLength(email) > 200 || email.startsWith('.') ||
      !new RegExp(`^${part}+@${part}+\\.${part}+$`, 'u').test(email)) {
    return 'Please enter a valid e-mail address.';
  }
  return null;
}

// ---------- mail ----------

// RFC 2047 encoded words, split so that no header line gets too long.
function encodeHeader(text) {
  if (/^[\x20-\x7e]*$/.test(text) && text.length < 60 && !text.includes('=?')) return text;
  const words = [];
  let chunk = '';
  for (const ch of text) {
    if (Buffer.byteLength(chunk + ch) > 39) { words.push(chunk); chunk = ''; }
    chunk += ch;
  }
  words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}

function displayName(name) {
  const encoded = encodeHeader(name);
  return encoded === name ? `"${name.replace(/[\\"]/g, '\\$&')}"` : encoded;
}

async function sendWelcomeMail(name, email) {
  const text = [
    `Hello ${name},`,
    '',
    'Welcome to the club! Your membership has been registered.',
    '',
    'Best wishes,',
    'The Club',
    '',
  ].join('\r\n');
  const message = [
    `From: The Club <${FROM}>`,
    `To: ${displayName(name)}\r\n <${email}>`,
    `Subject: ${encodeHeader('Welcome to the club')}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${FROM.split('@')[1]}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text).toString('base64').match(/.{1,76}/g).join('\r\n'),
    '',
  ].join('\r\n');
  await mkdir(MAIL_DIR, { recursive: true });
  await writeFile(join(MAIL_DIR, `${email}.eml`), message);
}

// ---------- CSV ----------

// UTF-16LE with BOM and tabs: Excel splits the columns and shows accents
// correctly whatever the regional list separator is.
function membersCsv() {
  const cell = (value) => {
    let s = String(value);
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // no formula injection
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  const text = rows.map((r) => r.map(cell).join('\t')).join('\r\n') + '\r\n';
  return Buffer.from('\uFEFF' + text, 'utf16le');
}

// ---------- badge ----------

const FONTS = [
  process.env.BADGE_FONT,
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/freefont/FreeSans.ttf',
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  'C:\\Windows\\Fonts\\arial.ttf',
].filter((path) => path && existsSync(path));

// Selects a font that can draw every character of the name.
function selectFont(doc, name) {
  const chars = [...name].filter((c) => c !== ' ');
  for (const path of FONTS) {
    try {
      doc.font(path);
      if (chars.every((c) => doc._font.font.hasGlyphForCodePoint(c.codePointAt(0)))) return;
    } catch (err) {
      console.error(`Cannot use font ${path}: ${err.message}`);
    }
  }
  // Built-in fallback covers Western European characters only.
  if (/^[\x20-\x7e\xa0-\xffŒœŠšŸŽž‘’“”–—]*$/.test(name)) { doc.font('Helvetica'); return; }
  throw new Error(`No font can print "${name}". Set BADGE_FONT to a Unicode .ttf file.`);
}

function badgePdf(member) {
  return new Promise((resolve, reject) => {
    const width = 255, height = 156; // 90 x 55 mm
    const doc = new PDFDocument({ size: [width, height], margin: 0, info: { Title: `Badge ${member.id}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(6, 6, width - 12, height - 12).stroke();
    doc.font('Helvetica').fontSize(11).text('CLUB MEMBER', 0, 22, { width, align: 'center' });

    selectFont(doc, member.name);
    const box = { width: width - 32, align: 'center' };
    const longestWord = () => Math.max(...member.name.split(/[ -]/).map((w) => doc.widthOfString(w)));
    let size = 24;
    doc.fontSize(size);
    while (size > 6 && (longestWord() > box.width || doc.heightOfString(member.name, box) > 72)) {
      doc.fontSize(--size);
    }
    const textHeight = doc.heightOfString(member.name, box);
    doc.text(member.name, 16, 82 - textHeight / 2, box);

    doc.font('Helvetica').fontSize(10).text(`No. ${member.id}`, 0, height - 28, { width, align: 'center' });
    doc.end();
  });
}

// ---------- pages ----------

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 1rem/1.5 system-ui, sans-serif; max-width: 30rem; margin: 3rem auto; padding: 0 1rem; overflow-wrap: anywhere; }
  label { display: block; margin-top: 1rem; }
  input { box-sizing: border-box; width: 100%; padding: .5rem; font: inherit; }
  button { margin-top: 1rem; padding: .5rem 1.5rem; font: inherit; }
  .error { color: #a00; }
</style>
</head>
<body>
${body}
</body>
</html>`;

const formPage = (error = '', name = '', email = '') => page('Join the club', `<h1>Join the club</h1>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/">
  <label for="name">Full name</label>
  <input id="name" name="name" autocomplete="name" maxlength="100" required value="${escapeHtml(name)}">
  <label for="email">E-mail address</label>
  <input id="email" name="email" type="email" autocomplete="email" maxlength="200" required value="${escapeHtml(email)}">
  <button type="submit">Join</button>
</form>
<p><small>We store your name and e-mail address to manage your membership. Your name appears on a public member page.</small></p>`);

const profileLink = (m) =>
  `<a id="profile-link" href="/members/${encodeURIComponent(m.slug)}">${escapeHtml(m.slug)}</a>`;

const welcomePage = (m) => page('Welcome', `<h1>Welcome, <span id="member-name">${escapeHtml(m.name)}</span>!</h1>
<p>You are member number ${m.id}. We have sent you a welcome e-mail.</p>
<p><a href="/members/${m.id}">Your public page</a> · <a href="/badges/${m.id}.pdf">Your badge</a></p>`);

const memberPage = (m) => page(m.name, `<h1>${escapeHtml(m.name)}</h1>
<p>Club member number ${m.id}</p>
<p>Share this page: ${profileLink(m)}</p>`);

// ---------- HTTP ----------

function send(res, status, type, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}
const html = (res, status, body) => send(res, status, 'text/html; charset=utf-8', body);
const notFound = (res) => html(res, 404, page('Not found', '<h1>Page not found</h1><p><a href="/">Home</a></p>'));

function isAdmin(req) {
  if (!ADMIN_TOKEN) return true;
  const [scheme, value = ''] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Basic') return false;
  const decoded = Buffer.from(value, 'base64').toString();
  const hash = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(decoded.slice(decoded.indexOf(':') + 1)), hash(ADMIN_TOKEN));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk); // drain the rest without keeping it
  }
  return size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8');
}

async function register(req, res) {
  const body = await readBody(req);
  if (body === null) return html(res, 413, formPage('The form data is too large.'));
  const form = new URLSearchParams(body);
  const name = cleanName(form.get('name') || '');
  const email = (form.get('email') || '').trim().normalize('NFC');

  const error = validate(name, email);
  if (error) return html(res, 400, formPage(error, name, email));
  const key = email.toLowerCase();
  if (emails.has(key)) return html(res, 409, formPage('This e-mail address is already registered.', name, email));

  emails.add(key);
  try {
    await sendWelcomeMail(name, email);
  } catch (err) {
    emails.delete(key);
    console.error(err);
    return html(res, 500, formPage('We could not send the welcome mail. Please try again.', name, email));
  }
  const member = { id: members.length + 1, name, email, slug: uniqueSlug(name) };
  members.push(member);
  bySlug.set(member.slug, member);
  html(res, 200, welcomePage(member));
}

async function handle(req, res) {
  const path = decodeURIComponent(req.url.split('?')[0]);

  if (req.method === 'POST' && path === '/') return register(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed', { Allow: 'GET, HEAD, POST' });
  }

  if (path === '/') return html(res, 200, formPage());

  if (path === '/api/members' || path === '/members.csv') {
    if (!isAdmin(req)) {
      return send(res, 401, 'text/plain; charset=utf-8', 'Authentication required',
        { 'WWW-Authenticate': 'Basic realm="Club admin", charset="UTF-8"' });
    }
    if (path === '/api/members') {
      const list = members.map(({ id, name, email }) => ({ id, name, email }));
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(list), { 'Cache-Control': 'no-store' });
    }
    return send(res, 200, 'text/csv; charset=utf-16le', membersCsv(), {
      'Content-Disposition': 'attachment; filename="members.csv"',
      'Cache-Control': 'no-store',
    });
  }

  let match = path.match(/^\/members\/([^/]+)$/);
  if (match) {
    const member = /^\d+$/.test(match[1]) ? members[Number(match[1]) - 1] : bySlug.get(match[1]);
    return member ? html(res, 200, memberPage(member)) : notFound(res);
  }

  match = path.match(/^\/badges\/(\d+)\.pdf$/);
  if (match) {
    const member = members[Number(match[1]) - 1];
    if (!member) return notFound(res);
    return send(res, 200, 'application/pdf', await badgePdf(member), {
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  }

  notFound(res);
}

http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    const badUrl = err instanceof URIError;
    if (!badUrl) console.error(err);
    if (res.headersSent) return res.destroy();
    send(res, badUrl ? 400 : 500, 'text/plain; charset=utf-8', badUrl ? 'Bad request' : 'Internal server error');
  });
}).listen(PORT, () => {
  console.log(`Listening on port ${PORT}`);
  if (!ADMIN_TOKEN) console.warn('ADMIN_TOKEN is not set: the member lists are public.');
});
