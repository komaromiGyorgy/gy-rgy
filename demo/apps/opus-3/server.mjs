// Club membership app. Run with: PORT=3000 MAIL_DIR=./mail node server.mjs
//
// Optional settings:
//   MAIL_FROM   sender address of the welcome mail
//   BADGE_FONT  path of a .ttf/.otf font for the badges. Without it, a font with wide
//               language coverage is looked up next to this file and in the system folders.
//
// There is no login: the member list, including e-mail addresses, is readable by anyone who
// can reach the port. Put access control in front of /api/members and /members.csv if the
// app is reachable from the internet.

import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { domainToASCII } from 'node:url';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT || 3000);
const MAIL_DIR = path.resolve(process.env.MAIL_DIR || 'mail');
const MAIL_FROM = process.env.MAIL_FROM || 'welcome@club.example';
const MAX_BODY_BYTES = 32 * 1024;
const MAX_NAME_LENGTH = 200;

/** @type {{id: number, name: string, email: string}[]} */
const members = [];

// ---------------------------------------------------------------- input

function cleanName(raw) {
  return raw
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    // Control characters and invisible direction overrides have no place in a name.
    .replace(/[\p{Cc}\p{Cs}\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu, '')
    .trim();
}

function checkName(name) {
  if (!name) return 'Please enter your name.';
  if (!/\p{L}/u.test(name)) return 'Please enter a name that contains letters.';
  if ([...name].length > MAX_NAME_LENGTH) {
    return `Please enter a name of at most ${MAX_NAME_LENGTH} characters.`;
  }
  return '';
}

function checkEmail(email) {
  if (!email) return 'Please enter your e-mail address.';
  const invalid = 'Please enter a valid e-mail address, such as ana@example.org.';
  const match = /^([^\s\p{C}@"<>()[\],;:\\]+)@([\p{L}\p{N}\p{M}.-]+)$/u.exec(email);
  if (!match) return invalid;
  const [, local, domain] = match;
  if (/^\.|\.\.|\.$/.test(local) || Buffer.byteLength(local) > 64) return invalid;
  const ascii = domainToASCII(domain);
  const label = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
  const labels = ascii.split('.');
  if (labels.length < 2 || !labels.every((part) => label.test(part))) return invalid;
  if (Buffer.byteLength(mailFileName(email)) > 255) return invalid;
  return '';
}

// ---------------------------------------------------------------- readable addresses

const LATIN = {
  // Latin letters that do not decompose into a base letter and an accent
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ħ: 'h',
  ŧ: 't', ŋ: 'n', ə: 'e', ĸ: 'k',
  // Greek
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l',
  μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f',
  χ: 'ch', ψ: 'ps', ω: 'o',
  // Cyrillic
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', ё: 'yo', є: 'ye', ж: 'zh', з: 'z',
  и: 'i', і: 'i', ї: 'yi', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ў: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: 'a', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', ђ: 'dj', ј: 'j', љ: 'lj', њ: 'nj',
  ћ: 'c', џ: 'dz', ѓ: 'gj', ќ: 'kj', ѕ: 'dz',
};

function latinLetter(char) {
  const lower = char.toLowerCase();
  if (!Object.hasOwn(LATIN, lower)) return undefined;
  const latin = LATIN[lower];
  return char === lower ? latin : latin.charAt(0).toUpperCase() + latin.slice(1);
}

/** Spells a name with plain Latin letters. Letters of scripts it does not know stay as they are. */
function toLatin(text) {
  const prepared = text
    .normalize('NFC')
    .replace(/([οΟ])[υύΥΎ]/g, (_, first) => (first === 'ο' ? 'ou' : 'Ou'));
  let result = '';
  for (const char of prepared) {
    const direct = latinLetter(char);
    if (direct !== undefined) {
      result += direct;
      continue;
    }
    for (const base of char.normalize('NFD').replace(/\p{M}/gu, '')) {
      result += latinLetter(base) ?? base;
    }
  }
  return result;
}

function slugOf(name) {
  const slug = toLatin(name)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'member';
}

// The id in the address keeps members with the same name apart.
function profilePath(member) {
  return `/members/${member.id}/${encodeURIComponent(slugOf(member.name))}`;
}

// ---------------------------------------------------------------- pages

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (char) => entities[char]);
}

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 2rem 1rem; background: #f3f5f4; color: #1c2522;
         font: 1rem/1.5 system-ui, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif; }
  main { max-width: 30rem; margin: 0 auto; padding: 2rem; background: #fff;
         border: 1px solid #d5dcd9; border-radius: .75rem; }
  h1 { margin: 0 0 1rem; font-size: 1.6rem; line-height: 1.25; }
  h1, p, a { overflow-wrap: anywhere; }
  label { display: block; margin-top: 1rem; font-weight: 600; }
  input { width: 100%; margin-top: .25rem; padding: .6rem .7rem; font: inherit;
          border: 1px solid #6f7d78; border-radius: .4rem; }
  input[aria-invalid="true"] { border-color: #b3261e; }
  button { margin-top: 1.5rem; padding: .7rem 1.4rem; font: inherit; font-weight: 600;
           color: #fff; background: #14614a; border: 0; border-radius: .4rem; cursor: pointer; }
  button:hover { background: #0e4a38; }
  :focus-visible { outline: 3px solid #e0a526; outline-offset: 2px; }
  a { color: #14614a; }
  .error { margin: .25rem 0 0; color: #b3261e; }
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

function formPage({ name = '', email = '', errors = {} } = {}) {
  const field = (id, label, value, attributes) => {
    const error = errors[id];
    return `  <label for="${id}">${label}</label>
  <input id="${id}" name="${id}" value="${escapeHtml(value)}" required ${attributes}${
    error ? ` aria-invalid="true" aria-describedby="${id}-error"` : ''}>
${error ? `  <p class="error" id="${id}-error" role="alert">${escapeHtml(error)}</p>\n` : ''}`;
  };
  const failed = Object.values(errors).some(Boolean);
  return page(failed ? 'Please check the form' : 'Join the club', `<h1>Join the club</h1>
<form method="post" action="/members" accept-charset="utf-8">
${field('name', 'Full name', name, 'type="text" autocomplete="name" dir="auto" spellcheck="false"')}
${field('email', 'E-mail address', email, 'type="email" autocomplete="email"')}
  <button type="submit">Become a member</button>
</form>`);
}

function welcomePage(member, mailSent) {
  return page('Welcome to the club', `<h1>Welcome, <bdi id="member-name" translate="no">${escapeHtml(member.name)}</bdi>!</h1>
<p>You are member number ${member.id}.</p>
<p>${mailSent
    ? `We have sent a welcome mail to ${escapeHtml(member.email)}.`
    : 'Your membership is saved, but we could not send the welcome mail.'}</p>
<p><a href="/members/${member.id}">Your public page</a></p>
<p><a href="/badges/${member.id}.pdf">Your badge to print (PDF)</a></p>`);
}

function memberPage(member) {
  return page(`${member.name} – club member`, `<h1><bdi translate="no">${escapeHtml(member.name)}</bdi></h1>
<p>Club member number ${member.id}</p>
<p>Share this page: <a id="profile-link" href="${escapeHtml(profilePath(member))}" translate="no">${escapeHtml(slugOf(member.name))}</a></p>`);
}

function messagePage(title, text) {
  return page(title, `<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(text)}</p>
<p><a href="/">Go to the start page</a></p>`);
}

// ---------------------------------------------------------------- mail

// "/" is allowed in an address but not in a file name.
function mailFileName(email) {
  return `${email.replace(/[%/*?|]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}.eml`;
}

/** Display name for a mail header: a quoted string, or RFC 2047 encoded words if not ASCII. */
function headerName(name) {
  if (/^[\x20-\x7e]*$/.test(name)) return `"${name.replace(/["\\]/g, '\\$&')}"`;
  const chunks = [''];
  for (const char of name) {
    // 45 bytes become 60 base64 characters, which keeps each word below the limit of 75.
    if (Buffer.byteLength(chunks.at(-1) + char) > 45) chunks.push('');
    chunks[chunks.length - 1] += char;
  }
  return chunks
    .map((chunk) => `=?UTF-8?B?${Buffer.from(chunk).toString('base64')}?=`)
    .join('\r\n ');
}

function welcomeMail(member) {
  const at = member.email.lastIndexOf('@');
  const address = `${member.email.slice(0, at)}@${domainToASCII(member.email.slice(at + 1))}`;
  return [
    `From: "The Club" <${MAIL_FROM}>`,
    `To: ${headerName(member.name)}\r\n <${address}>`,
    'Subject: Welcome to the club',
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${MAIL_FROM.split('@').pop()}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    `Hello ${member.name},`,
    '',
    'welcome to the club! We are happy to have you with us.',
    '',
    `Your member number is ${member.id}.`,
    '',
    'Best regards',
    'The Club',
    '',
  ].join('\r\n');
}

async function sendWelcomeMail(member) {
  await mkdir(MAIL_DIR, { recursive: true });
  await writeFile(path.join(MAIL_DIR, mailFileName(member.email)), welcomeMail(member), 'utf8');
}

// ---------------------------------------------------------------- CSV for Excel

function csvCell(value) {
  let text = String(value);
  // Excel would run a cell that starts like this as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";,\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// The byte order mark makes Excel read UTF-8. The semicolon is the list separator of Excel in
// most European regional settings; with a comma, everything would land in one column there.
function membersCsv() {
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- badge

// The fonts built into PDF only know Western European letters, so a real font is embedded.
const FONT_FILES = [
  'DejaVuSans-Bold.ttf', 'NotoSans-Bold.ttf', 'LiberationSans-Bold.ttf', 'Arial Bold.ttf',
  'arialbd.ttf', 'segoeuib.ttf', 'OpenSans-Bold.ttf', 'Roboto-Bold.ttf', 'FreeSansBold.ttf',
  'FreeSansBold.otf', 'Carlito-Bold.ttf', 'Ubuntu-B.ttf', 'DejaVuSans.ttf', 'NotoSans-Regular.ttf',
  'LiberationSans-Regular.ttf', 'Arial.ttf', 'segoeui.ttf', 'OpenSans-Regular.ttf',
  'Roboto-Regular.ttf', 'FreeSans.ttf', 'FreeSans.otf', 'Arial Unicode.ttf',
  'NotoSansGeorgian-Bold.ttf', 'NotoSansArmenian-Bold.ttf',
].map((file) => file.toLowerCase());

function findFonts() {
  const home = process.env.HOME || process.env.USERPROFILE;
  const folders = [
    path.join(import.meta.dirname, 'fonts'),
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    ...(home ? [path.join(home, '.local/share/fonts'), path.join(home, '.fonts')] : []),
    '/System/Library/Fonts',
    '/Library/Fonts',
    path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts'),
  ];
  const found = [];
  for (const folder of folders) {
    let entries;
    try {
      entries = readdirSync(folder, { recursive: true });
    } catch {
      continue; // This folder does not exist on this system.
    }
    for (const entry of entries) {
      const rank = FONT_FILES.indexOf(path.basename(entry).toLowerCase());
      if (rank >= 0) found.push({ rank, file: path.join(folder, entry) });
    }
  }
  found.sort((a, b) => a.rank - b.rank);
  const files = found.map((font) => font.file);
  return process.env.BADGE_FONT ? [process.env.BADGE_FONT, ...files] : files;
}

const fontFiles = findFonts();
const loadedFonts = new Map();

function loadFont(file) {
  if (!loadedFonts.has(file)) {
    let font = null;
    try {
      const probe = new PDFDocument({ autoFirstPage: false });
      probe.font(file);
      font = probe._font.font;
    } catch (error) {
      console.error(`Cannot use the font ${file}: ${error.message}`);
    }
    loadedFonts.set(file, font);
  }
  return loadedFonts.get(file);
}

const BUILT_IN_LETTERS = /^[\x20-\x7e\xa1-\xac\xae-\xffŒœŠšŽžŸƒ‘’“”„‚–—…•€™]$/u;

/** Picks a font that has every letter of the name, and the text to print with it. */
function badgeFont(name) {
  const codePoints = [...name].map((char) => char.codePointAt(0));
  const file = fontFiles.find((candidate) => {
    const font = loadFont(candidate);
    return font && codePoints.every((codePoint) => font.hasGlyphForCodePoint(codePoint));
  });
  if (file) return { font: file, text: name };

  const text = [...name]
    .map((char) => (BUILT_IN_LETTERS.test(char) ? char : toLatin(char)))
    .join('')
    .replace(/./gu, (char) => (BUILT_IN_LETTERS.test(char) ? char : '?'));
  if (text !== name) {
    console.warn('No installed font has all letters of a name; its badge uses a simplified '
      + 'spelling. Set BADGE_FONT to a font such as DejaVuSans-Bold.ttf.');
  }
  return { font: 'Helvetica-Bold', text };
}

function badgePdf(member) {
  return new Promise((resolve, reject) => {
    const width = 298; // A7 landscape, in points
    const height = 210;
    const inner = width - 40;
    const nameTop = 62;
    const nameHeight = 96;
    const doc = new PDFDocument({
      size: [width, height],
      margin: 0,
      lang: 'en',
      info: { Title: `Badge of ${member.name}`, Author: 'The Club' },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(0, 0, width, 44).fill('#14614a');
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#ffffff')
      .text('CLUB MEMBER', 20, 16, { width: inner, align: 'center' });

    // Use the largest size at which the name fits without breaking a word.
    const { font, text } = badgeFont(member.name);
    doc.font(font);
    const fits = (size) => {
      doc.fontSize(size);
      return text.split(' ').every((word) => doc.widthOfString(word) <= inner - 1)
        && doc.heightOfString(text, { width: inner, align: 'center' }) <= nameHeight;
    };
    let size = 34;
    while (size > 7 && !fits(size)) size -= 1;
    doc.fontSize(size);
    const textHeight = Math.min(
      nameHeight,
      doc.heightOfString(text, { width: inner, align: 'center' }),
    );
    doc.fillColor('#1c2522')
      .text(text, 20, nameTop + (nameHeight - textHeight) / 2, { width: inner, align: 'center' });

    doc.font('Helvetica').fontSize(12).fillColor('#4a5753')
      .text(`Member no. ${member.id}`, 20, 176, { width: inner, align: 'center' });
    doc.end();
  });
}

// ---------------------------------------------------------------- server

class HttpError extends Error {
  constructor(status, title, text, headers = {}) {
    super(title);
    Object.assign(this, { status, title, text, headers });
  }
}

function send(res, status, type, body, headers = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...headers,
  });
  res.end(res.req.method === 'HEAD' ? undefined : data);
}

function sendHtml(res, status, html, headers = {}) {
  send(res, status, 'text/html; charset=utf-8', html, {
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...headers,
  });
}

async function readForm(req) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') {
    throw new HttpError(415, 'Unsupported format', 'Please use the form on the start page.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Keep reading but drop the data, so that the browser still gets the answer.
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    else if (size > MAX_BODY_BYTES * 32) break;
  }
  if (size > MAX_BODY_BYTES) {
    throw new HttpError(413, 'Too much data', 'The form contained too much text.', {
      Connection: 'close',
    });
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

async function join(req, res) {
  const form = await readForm(req);
  const name = cleanName(form.get('name') ?? '');
  const email = (form.get('email') ?? '').normalize('NFC').trim();
  const errors = { name: checkName(name), email: checkEmail(email) };
  if (errors.name || errors.email) {
    sendHtml(res, 422, formPage({ name, email, errors }));
    return;
  }
  if (members.some((member) => member.email.toLowerCase() === email.toLowerCase())) {
    errors.email = 'This e-mail address already belongs to a member.';
    sendHtml(res, 409, formPage({ name, email, errors }));
    return;
  }

  const member = { id: members.length + 1, name, email };
  members.push(member);
  let mailSent = true;
  try {
    await sendWelcomeMail(member);
  } catch (error) {
    mailSent = false;
    console.error(`Welcome mail for member ${member.id} failed:`, error);
  }
  sendHtml(res, 200, welcomePage(member, mailSent));
}

function memberById(id) {
  const member = members[Number(id) - 1];
  if (!member) throw new HttpError(404, 'Member not found', 'There is no member with this number.');
  return member;
}

const routes = [
  ['GET', /^\/$/, (req, res) => sendHtml(res, 200, formPage())],
  ['POST', /^\/members$/, join],
  ['GET', /^\/api\/members$/, (req, res) =>
    send(res, 200, 'application/json; charset=utf-8', JSON.stringify(members))],
  ['GET', /^\/members\.csv$/, (req, res) =>
    send(res, 200, 'text/csv; charset=utf-8', membersCsv(), {
      'Content-Disposition': 'attachment; filename="members.csv"',
    })],
  ['GET', /^\/members\/([1-9]\d*)$/, (req, res, [id]) =>
    sendHtml(res, 200, memberPage(memberById(id)))],
  ['GET', /^\/members\/([1-9]\d*)\/([^/]+)$/, (req, res, [id], pathname) => {
    const member = memberById(id);
    const address = profilePath(member);
    if (pathname === address) sendHtml(res, 200, memberPage(member));
    else send(res, 302, 'text/plain; charset=utf-8', 'Moved', { Location: address });
  }],
  ['GET', /^\/badges\/([1-9]\d*)\.pdf$/, async (req, res, [id]) => {
    const member = memberById(id);
    send(res, 200, 'application/pdf', await badgePdf(member), {
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  }],
];

async function handle(req, res) {
  const pathname = req.url.split('?')[0];
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const matching = routes.filter(([, pattern]) => pattern.test(pathname));
  if (!matching.length) {
    throw new HttpError(404, 'Page not found', 'There is no page at this address.');
  }
  const route = matching.find(([allowed]) => allowed === method);
  if (!route) {
    throw new HttpError(405, 'Not possible', 'This address does not support this request.', {
      Allow: matching.map(([allowed]) => (allowed === 'GET' ? 'GET, HEAD' : allowed)).join(', '),
    });
  }
  const [, pattern, handler] = route;
  await handler(req, res, pattern.exec(pathname).slice(1), pathname);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    const known = error instanceof HttpError;
    if (!known) {
      if (req.destroyed && !req.complete) return; // The visitor closed the connection.
      console.error(error);
    }
    if (res.headersSent || res.destroyed) {
      res.destroy();
      return;
    }
    if (known) sendHtml(res, error.status, messagePage(error.title, error.text), error.headers);
    else sendHtml(res, 500, messagePage('Something went wrong', 'Please try again later.'));
  });
});

server.on('error', (error) => {
  console.error(`Cannot start the server: ${error.message}`);
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`Club app listens on port ${server.address().port}, mail goes to ${MAIL_DIR}`);
  if (!fontFiles.length) {
    console.warn('No font for the badges found: names with letters outside Western European '
      + 'languages are printed in a simplified spelling. Set BADGE_FONT to a .ttf file.');
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
