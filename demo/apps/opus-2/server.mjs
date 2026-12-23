// Club membership app. Run with: PORT=3000 MAIL_DIR=./mail node server.mjs
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { domainToASCII } from 'node:url';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT || 3000);
const MAIL_DIR = path.resolve(process.env.MAIL_DIR || 'mail');
const MAX_BODY = 16 * 1024;
const MAX_NAME = 200;

/** @type {{id: number, name: string, email: string, mailed: boolean}[]} */
const members = [];

// ---------------------------------------------------------------- input

function cleanName(raw) {
  return raw
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    // control characters, invisible characters and text direction overrides
    .replace(/[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu, '')
    .trim();
}

function isEmail(email) {
  if (Buffer.byteLength(email) > 250) return false; // still fits a file name with ".eml"
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (at < 1 || Buffer.byteLength(local) > 64) return false;
  const atom = "[\\p{L}\\p{M}\\p{N}!#$%&'*+/=?^_`{|}~\\-]+";
  if (!new RegExp(`^${atom}(?:\\.${atom})*$`, 'u').test(local)) return false;
  if (!/^[\p{L}\p{M}\p{N}.-]+$/u.test(domain)) return false;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
    .test(domainToASCII(domain));
}

// ---------------------------------------------------------------- Latin spelling

const LATIN = new Map(
  `ß:ss æ:ae œ:oe ø:o đ:d ð:d þ:th ł:l ı:i ħ:h ŧ:t ŋ:ng ə:e ĸ:k
   α:a β:v γ:g δ:d ε:e ζ:z η:i θ:th ι:i κ:k λ:l μ:m ν:n ξ:x ο:o π:p ρ:r σ:s ς:s τ:t υ:y φ:f χ:ch ψ:ps ω:o
   а:a б:b в:v г:g ґ:g д:d е:e ё:yo є:ye ж:zh з:z и:i і:i ї:yi й:y к:k л:l м:m н:n о:o п:p р:r с:s т:t у:u
   ў:u ф:f х:kh ц:ts ч:ch ш:sh щ:shch ъ: ы:y ь: э:e ю:yu я:ya ј:j љ:lj њ:nj ћ:c ђ:dj џ:dz ѓ:gj ќ:kj ѕ:dz
   ა:a ბ:b გ:g დ:d ე:e ვ:v ზ:z თ:t ი:i კ:k ლ:l მ:m ნ:n ო:o პ:p ჟ:zh რ:r ს:s ტ:t უ:u ფ:p ქ:k ღ:gh ყ:q
   შ:sh ჩ:ch ც:ts ძ:dz წ:ts ჭ:ch ხ:kh ჯ:j ჰ:h
   ա:a բ:b գ:g դ:d ե:e զ:z է:e ը:y թ:t ժ:zh ի:i լ:l խ:kh ծ:ts կ:k հ:h ձ:dz ղ:gh ճ:ch մ:m յ:y ն:n շ:sh ո:o
   չ:ch պ:p ջ:j ռ:r ս:s վ:v տ:t ր:r ց:ts ւ:v փ:p ք:k օ:o ֆ:f և:ev`
    .split(/\s+/)
    .map((pair) => pair.split(':')),
);

// Letters that are read as a pair.
const PAIRS = [
  [/ο[υύ]/giu, 'ou'],
  [/α[υύ](?=[θκξπσςτφχψ]|$|\s)/giu, 'af'],
  [/α[υύ]/giu, 'av'],
  [/ε[υύ](?=[θκξπσςτφχψ]|$|\s)/giu, 'ef'],
  [/ε[υύ]/giu, 'ev'],
  [/γγ/giu, 'ng'],
  [/(?<!\p{L})μπ/giu, 'b'],
  [/ու/giu, 'u'],
];

function likeCase(source, latin) {
  const first = [...source][0];
  return first === first.toLowerCase() ? latin : latin.charAt(0).toUpperCase() + latin.slice(1);
}

function toLatin(text) {
  let out = text.normalize('NFC');
  for (const [pattern, latin] of PAIRS) out = out.replace(pattern, (m) => likeCase(m, latin));
  return [...out]
    .map((char) => {
      const lower = char.toLowerCase();
      if (LATIN.has(lower)) return likeCase(char, LATIN.get(lower));
      return [...char.normalize('NFD').replace(/[\u0300-\u036f]/g, '')]
        .map((c) => (LATIN.has(c.toLowerCase()) ? likeCase(c, LATIN.get(c.toLowerCase())) : c))
        .join('');
    })
    .join('');
}

function slugOf(name) {
  // Letters of scripts without a Latin spelling above stay as they are.
  return (
    toLatin(name)
      .toLowerCase()
      .replace(/['’‘ʼʹ`´·]/gu, '')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'member'
  );
}

const profilePath = (member) => `/members/${member.id}/${encodeURIComponent(slugOf(member.name))}`;

// ---------------------------------------------------------------- HTML

const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 1.0625rem/1.5 system-ui, sans-serif; color: #1d2430; background: #f3f5f8; margin: 0; padding: 2rem 1rem; }
  main { max-width: 30rem; margin: 0 auto; background: #fff; padding: 1.5rem 2rem 2rem; border-radius: .75rem; border: 1px solid #dbe0e8; }
  h1 { line-height: 1.25; overflow-wrap: anywhere; }
  label { display: block; margin-top: 1rem; font-weight: 600; }
  input { box-sizing: border-box; width: 100%; font: inherit; padding: .5rem .65rem; border: 1px solid #7b8698; border-radius: .4rem; }
  button { margin-top: 1.5rem; font: inherit; font-weight: 600; padding: .6rem 1.4rem; color: #fff; background: #1f4e9e; border: 0; border-radius: .4rem; cursor: pointer; }
  a { color: #1f4e9e; overflow-wrap: anywhere; }
  .error { color: #a3141f; margin: .25rem 0 0; }
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

function formPage(values = { name: '', email: '' }, errors = {}) {
  const field = (id, label, attributes) => `<label for="${id}">${label}</label>
<input id="${id}" name="${id}" value="${escapeHtml(values[id])}" required ${attributes}${
    errors[id] ? ` aria-invalid="true" aria-describedby="${id}-error"` : ''
  }>
${errors[id] ? `<p class="error" id="${id}-error">${escapeHtml(errors[id])}</p>` : ''}`;
  // The address is not type="email": browsers refuse valid addresses such as josé@example.com there.
  return page(
    'Join the club',
    `<h1>Join the club</h1>
<form method="post" action="/members" accept-charset="utf-8">
${field('name', 'Full name', `type="text" dir="auto" autocomplete="name" maxlength="${MAX_NAME}"`)}
${field('email', 'E-mail address', 'type="text" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="250"')}
<button type="submit">Join</button>
</form>`,
  );
}

function welcomePage(member) {
  return page(
    'Welcome to the club',
    `<h1>Welcome, <bdi id="member-name">${escapeHtml(member.name)}</bdi>!</h1>
<p>You are member number ${member.id}.</p>
<p>${
      member.mailed
        ? 'We have sent you a welcome mail.'
        : 'Your membership is saved, but we could not send your welcome mail.'
    }</p>
<p><a href="/members/${member.id}">Your public page</a></p>
<p><a href="/badges/${member.id}.pdf">Your badge to print (PDF)</a></p>`,
  );
}

function memberPage(member) {
  return page(
    `${member.name} – club member`,
    `<h1><bdi>${escapeHtml(member.name)}</bdi></h1>
<p>Club member number ${member.id}</p>
<p>Share this page: <a id="profile-link" href="${escapeHtml(profilePath(member))}">${escapeHtml(slugOf(member.name))}</a></p>`,
  );
}

const messagePage = (title, text) =>
  page(title, `<h1>${escapeHtml(title)}</h1>\n<p>${escapeHtml(text)}</p>\n<p><a href="/">To the start page</a></p>`);

// ---------------------------------------------------------------- mail

const needsEncoding = (text) => /[^\x20-\x7e]|=\?/.test(text) || text.length > 60;

// RFC 2047: short encoded words that never cut a character in half.
function encodeWords(text) {
  const chunks = [''];
  for (const char of text) {
    if (Buffer.byteLength(chunks.at(-1) + char) > 39) chunks.push('');
    chunks[chunks.length - 1] += char;
  }
  return chunks.map((c) => `=?UTF-8?B?${Buffer.from(c).toString('base64')}?=`).join('\r\n ');
}

function buildMail(member) {
  const at = member.email.lastIndexOf('@');
  const address = `${member.email.slice(0, at)}@${domainToASCII(member.email.slice(at + 1))}`;
  const displayName = needsEncoding(member.name)
    ? encodeWords(member.name)
    : `"${member.name.replace(/["\\]/g, '\\$&')}"`;
  const subject = `Welcome to the club, ${member.name}`;
  const text = [
    `Hello ${member.name},`,
    '',
    'welcome to the club! We are glad to have you with us.',
    '',
    `Your member number is ${member.id}.`,
    '',
    'Best wishes',
    'Your club',
    '',
  ].join('\r\n');
  return [
    'From: "The Club" <club@example.test>',
    `To: ${displayName}\r\n <${address}>`,
    `Subject: ${needsEncoding(subject) ? encodeWords(subject) : subject}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@example.test>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n'),
    '',
  ].join('\r\n');
}

async function sendWelcomeMail(member) {
  // "/" is legal in an address but not in a file name.
  const fileName = `${member.email.replace(/[/\\:*?"<>|]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}.eml`;
  await mkdir(MAIL_DIR, { recursive: true });
  await writeFile(path.join(MAIL_DIR, fileName), buildMail(member));
}

// ---------------------------------------------------------------- CSV

function csvCell(value) {
  let text = String(value);
  // Excel would run a value that starts like this as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

// Byte order mark: Excel then reads UTF-8. Semicolon: the list separator of Excel in most of Europe.
function membersCsv() {
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- badge

// The fonts built into PDF only know Western European letters, so the badge
// uses an installed font that has every letter of the name.
const FONT_PREFERENCE = [
  /^DejaVuSans-Bold\./i,
  /^NotoSans-Bold\./i,
  /^LiberationSans-Bold\./i,
  /^(arialbd|Arial Bold)\./i,
  /^FreeSansBold\./i,
  /^(Roboto|OpenSans|Ubuntu)-B(old)?\./i,
  /^(DejaVuSans|NotoSans-Regular|LiberationSans-Regular|arial|Arial Unicode|FreeSans)\./i,
  /^NotoSans(Georgian|Armenian|Hebrew|Arabic)-(Bold|Regular)\./i,
  /sans.*(bold|regular)\./i,
];

function findFonts() {
  const directories = [
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    path.join(homedir(), '.fonts'),
    path.join(homedir(), '.local/share/fonts'),
    '/Library/Fonts',
    '/System/Library/Fonts',
    path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts'),
  ];
  const found = [];
  for (const directory of directories) {
    let files = [];
    try {
      files = readdirSync(directory, { recursive: true });
    } catch {
      continue; // not on this system
    }
    for (const file of files) {
      const base = path.basename(file);
      if (!/\.(ttf|otf)$/i.test(base) || base.includes('[')) continue;
      const rank = FONT_PREFERENCE.findIndex((pattern) => pattern.test(base));
      found.push({ file: path.join(directory, file), rank: rank < 0 ? FONT_PREFERENCE.length : rank });
    }
  }
  return found
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 60)
    .map((f) => f.file);
}

const FONTS = findFonts();
if (FONTS.length === 0) {
  console.warn('No TrueType fonts found: badges will spell non-Western names in Latin letters. Install e.g. fonts-dejavu.');
}

function fontCovers(file, text) {
  try {
    const probe = new PDFDocument({ autoFirstPage: false });
    probe.font(file);
    const { font } = probe._font;
    return [...text].every((c) => c === ' ' || font.hasGlyphForCodePoint(c.codePointAt(0)));
  } catch {
    return false; // unreadable font
  }
}

function badgeText(name) {
  const file = FONTS.find((f) => fontCovers(f, name));
  if (file) return { font: file, text: name };
  const western = /^[\x20-\x7e\xa0-\xffŒœŠšŽžŸ‘’“”–—]*$/;
  if (western.test(name)) return { font: 'Helvetica-Bold', text: name };
  console.warn('No installed font has all letters of a name; its badge uses Latin letters.');
  const latin = [...toLatin(name)].map((c) => (western.test(c) ? c : '?')).join('');
  return { font: 'Helvetica-Bold', text: latin };
}

function badgePdf(member) {
  return new Promise((resolve, reject) => {
    const width = 255; // 90 x 55 mm
    const height = 156;
    const inner = width - 32;
    const box = { top: 42, height: 76 };
    const doc = new PDFDocument({
      size: [width, height],
      margin: 0,
      info: { Title: `Badge ${member.name}` },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(0, 0, width, 30).fill('#1f4e9e');
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#ffffff');
    doc.text('CLUB MEMBER', 16, 10, { width: inner, align: 'center' });

    const { font, text } = badgeText(member.name);
    const options = { width: inner, align: 'center' };
    doc.font(font).fillColor('#1d2430');
    let size = 28;
    const fits = () =>
      text.split(/\s+|(?<=-)/).every((word) => doc.widthOfString(word) <= inner) &&
      doc.heightOfString(text, options) <= box.height;
    while (!fits.call(null, doc.fontSize(size)) && size > 6) size -= 1;
    const textHeight = Math.min(doc.heightOfString(text, options), box.height);
    doc.text(text, 16, box.top + (box.height - textHeight) / 2, options);

    doc.font('Helvetica').fontSize(10).fillColor('#4a5568');
    doc.text(`Member no. ${member.id}`, 16, 132, { width: inner, align: 'center' });
    doc.end();
  });
}

// ---------------------------------------------------------------- HTTP

class HttpError extends Error {
  constructor(status, title, text) {
    super(title);
    Object.assign(this, { status, title, text });
  }
}

const notFound = () => new HttpError(404, 'Not found', 'There is nothing at this address.');

function send(res, status, type, body, headers = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...headers,
  });
  res.end(res.req.method === 'HEAD' ? undefined : data);
}

const sendHtml = (res, status, html, headers) => send(res, status, 'text/html; charset=utf-8', html, headers);
const redirect = (res, status, location) => send(res, status, 'text/plain; charset=utf-8', '', { Location: location });

async function readForm(req) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') {
    throw new HttpError(415, 'Cannot read this', 'Please use the form on the start page.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  if (size > MAX_BODY) throw new HttpError(413, 'Too much text', 'Please send a shorter name and address.');
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

async function join(req, res) {
  const form = await readForm(req);
  const name = cleanName(form.get('name') ?? '');
  const email = (form.get('email') ?? '').normalize('NFC').trim();

  const errors = {};
  let status = 400;
  if (!/\p{L}/u.test(name)) errors.name = 'Please enter your name.';
  else if (name.length > MAX_NAME) errors.name = `Please use at most ${MAX_NAME} characters.`;
  if (!isEmail(email)) {
    errors.email = 'Please enter a valid e-mail address, such as ana@example.com.';
  } else if (members.some((m) => m.email.toLowerCase() === email.toLowerCase())) {
    errors.email = 'There is already a member with this e-mail address.';
    if (!errors.name) status = 409;
  }
  if (Object.keys(errors).length > 0) return sendHtml(res, status, formPage({ name, email }, errors));

  const member = { id: members.length + 1, name, email, mailed: false };
  members.push(member);
  try {
    await sendWelcomeMail(member);
    member.mailed = true;
  } catch (error) {
    console.error(`Welcome mail for member ${member.id} failed:`, error);
  }
  // Redirect, so that reloading the welcome page does not send the form again.
  redirect(res, 303, `/welcome/${member.id}`);
}

function memberById(id) {
  const member = members[Number(id) - 1];
  if (!member) throw new HttpError(404, 'Not found', 'There is no member with this number.');
  return member;
}

async function handle(req, res) {
  const pathname = req.url.split('?')[0];

  if (req.method === 'POST') {
    if (pathname === '/members') return join(req, res);
    throw notFound();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    throw new HttpError(405, 'Not allowed', 'This address does not support that.');
  }

  if (pathname === '/') return sendHtml(res, 200, formPage());
  if (pathname === '/members') return redirect(res, 302, '/');
  if (pathname === '/api/members') {
    const list = members.map(({ id, name, email }) => ({ id, name, email }));
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(list));
  }
  if (pathname === '/members.csv') {
    return send(res, 200, 'text/csv; charset=utf-8', membersCsv(), {
      'Content-Disposition': 'attachment; filename="members.csv"',
    });
  }

  let match = pathname.match(/^\/welcome\/([1-9]\d*)$/);
  if (match) return sendHtml(res, 200, welcomePage(memberById(match[1])));

  match = pathname.match(/^\/badges\/([1-9]\d*)\.pdf$/);
  if (match) {
    const member = memberById(match[1]);
    return send(res, 200, 'application/pdf', await badgePdf(member), {
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  }

  match = pathname.match(/^\/members\/([1-9]\d*)(\/[^/]*)?$/);
  if (match) {
    const member = memberById(match[1]);
    // The number finds the member; a mistyped name leads to the right address.
    if (match[2] !== undefined && pathname !== profilePath(member)) {
      return redirect(res, 302, profilePath(member));
    }
    return sendHtml(res, 200, memberPage(member));
  }

  throw notFound();
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (!(error instanceof HttpError)) console.error(error);
    if (res.headersSent || res.destroyed) return res.destroy();
    const known = error instanceof HttpError;
    sendHtml(
      res,
      known ? error.status : 500,
      known
        ? messagePage(error.title, error.text)
        : messagePage('Something went wrong', 'Please try again in a moment.'),
      known && error.status === 405 ? { Allow: 'GET, HEAD, POST' } : {},
    );
  });
});

server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
  });
}
