// Club membership app. Run with: PORT=3000 MAIL_DIR=./mail node server.mjs
//
// Optional settings:
//   CLUB_NAME   shown on pages, badges and in mails
//   MAIL_FROM   sender address of the welcome mail
//   BADGE_FONT  path to a .ttf/.otf font for badges. Without it, a system font
//               that covers the member's name is used (e.g. DejaVu, Noto Sans).
//               The fonts built into PDF only cover Western European letters, so
//               the machine needs such a font to print names like Łukasz or Ελένη.
//
// Note: /api/members and /members.csv contain e-mail addresses and have no login.
// Put them behind access control before exposing the app to the internet.

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { domainToASCII } from 'node:url';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT || 3000);
const MAIL_DIR = process.env.MAIL_DIR || 'mail';
const CLUB_NAME = process.env.CLUB_NAME || 'The Club';
const MAIL_FROM = process.env.MAIL_FROM || 'club@example.test';
const MAX_BODY = 64 * 1024;
const MAX_NAME = 200;

/** @type {{id: number, name: string, email: string, emailKey: string, mailed: boolean}[]} */
const members = [];

// ---------------------------------------------------------------- input

function cleanName(value) {
  return value
    .normalize('NFC')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .replace(/\p{Cf}/gu, '') // invisible and text-direction characters
    .trim();
}

/** Returns { address, ascii, key } or null if the address is not usable. */
function parseEmail(value) {
  const address = value.normalize('NFC').trim();
  const match = /^([^\s@"(),:;<>[\]\\\p{C}]+)@([^\s@\p{C}]+)$/u.exec(address);
  if (!match || Buffer.byteLength(address) > 250) return null;
  const [, local, domain] = match;
  if (Buffer.byteLength(local) > 64 || /^\.|\.\.|\.$/.test(local)) return null;
  const asciiDomain = domainToASCII(domain);
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:xn--[a-z0-9-]+|[a-z]{2,63})$/.test(asciiDomain)) {
    return null;
  }
  const ascii = `${local}@${asciiDomain}`;
  return { address, ascii, key: ascii.toLowerCase() };
}

// ---------------------------------------------------------------- readable addresses

const LATIN = new Map(
  `ß:ss æ:ae œ:oe ø:o ł:l đ:d ð:d þ:th ħ:h ı:i ŋ:n ĸ:k ŧ:t ə:a ŀ:l
   α:a β:v γ:g δ:d ε:e ζ:z η:i θ:th ι:i κ:k λ:l μ:m ν:n ξ:x ο:o π:p ρ:r σ:s ς:s
   τ:t υ:y φ:f χ:ch ψ:ps ω:o
   а:a б:b в:v г:g д:d е:e ё:yo ж:zh з:z и:i й:y к:k л:l м:m н:n о:o п:p р:r с:s
   т:t у:u ф:f х:kh ц:ts ч:ch ш:sh щ:shch ъ:a ы:y ь: э:e ю:yu я:ya
   і:i ї:yi є:ye ґ:g ў:u ђ:dj ј:j љ:lj њ:nj ћ:c џ:dz ѓ:gj ќ:kj ѕ:dz
   ა:a ბ:b გ:g დ:d ე:e ვ:v ზ:z თ:t ი:i კ:k ლ:l მ:m ნ:n ო:o პ:p ჟ:zh რ:r ს:s ტ:t
   უ:u ფ:p ქ:k ღ:gh ყ:q შ:sh ჩ:ch ც:ts ძ:dz წ:ts ჭ:ch ხ:kh ჯ:j ჰ:h
   ա:a բ:b գ:g դ:d ե:e զ:z է:e ը:y թ:t ժ:zh ի:i լ:l խ:kh ծ:ts կ:k հ:h ձ:dz ղ:gh
   ճ:ch մ:m յ:y ն:n շ:sh ո:o չ:ch պ:p ջ:j ռ:r ս:s վ:v տ:t ր:r ց:ts ւ:v փ:p ք:k
   օ:o ֆ:f և:ev`
    .trim()
    .split(/\s+/)
    .map((pair) => pair.normalize('NFC').split(':')),
);

function letterToLatin(char) {
  const base = char.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const mapped = LATIN.get(char.toLowerCase()) ?? LATIN.get(base.toLowerCase());
  if (mapped === undefined) return base;
  return char === char.toLowerCase() ? mapped : mapped.charAt(0).toUpperCase() + mapped.slice(1);
}

/** Writes European scripts in plain Latin letters. Unknown scripts stay as they are. */
function toLatin(text) {
  let source = text.normalize('NFC');
  if (/[іїєґ]/i.test(source)) {
    // Ukrainian reads these two letters differently from its neighbours
    source = source.replace(/г/g, 'h').replace(/Г/g, 'H').replace(/и/g, 'y').replace(/И/g, 'Y');
  }
  source = source
    .replace(/(?<!\p{L})μπ/gu, 'b')
    .replace(/(?<!\p{L})Μπ/gu, 'B')
    .replace(/(?<=[οΟ])[υύ]/g, 'u')
    .replace(/(?<=[αεΑΕ])[υύ](?=[θκξπσςτφχψ]|(?!\p{L}))/gu, 'f')
    .replace(/(?<=[αεΑΕ])[υύ]/g, 'v');
  return Array.from(source, letterToLatin).join('');
}

function slugOf(name) {
  const slug = toLatin(name.toLowerCase())
    .toLowerCase()
    .replace(/['’‘ʼ`´·]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'member';
}

const profilePath = (member) => `/members/${member.id}/${encodeURIComponent(slugOf(member.name))}`;

// ---------------------------------------------------------------- mail

/** Encodes a display name for a mail header (RFC 5322 / RFC 2047). */
function mailPhrase(text) {
  if (/^[\x20-\x7e]{1,60}$/.test(text) && !text.includes('=?')) {
    return `"${text.replace(/["\\]/g, '\\$&')}"`;
  }
  const parts = [''];
  for (const char of text) {
    if (Buffer.byteLength(parts.at(-1) + char) > 42) parts.push('');
    parts[parts.length - 1] += char;
  }
  return parts.map((part) => `=?UTF-8?B?${Buffer.from(part).toString('base64')}?=`).join('\r\n ');
}

async function sendWelcomeMail(member, asciiAddress) {
  const text = [
    `Hello ${member.name},`,
    '',
    `welcome to ${CLUB_NAME}! We are glad to have you with us.`,
    '',
    `Your member number is ${member.id}.`,
    '',
    'Best wishes,',
    CLUB_NAME,
    '',
  ].join('\r\n');

  const message = [
    `From: ${mailPhrase(CLUB_NAME)} <${MAIL_FROM}>`,
    `To: ${mailPhrase(member.name)}\r\n <${asciiAddress}>`,
    'Subject: Welcome to the club',
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${MAIL_FROM.split('@').at(-1)}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n'),
    '',
  ].join('\r\n');

  // "/" and a few others are legal in addresses but not in file names
  const fileName = member.email.replace(/[/\\*?|:"<>]/g, (char) => encodeURIComponent(char).replace('*', '%2A'));
  await mkdir(MAIL_DIR, { recursive: true });
  await writeFile(join(MAIL_DIR, `${fileName}.eml`), message);
}

// ---------------------------------------------------------------- CSV

/** Excel would run cells that start with these characters as formulas. */
function csvCell(value) {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Byte order mark and semicolons: what Excel expects in most of Europe. */
function membersCsv() {
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  return '\ufeff' + rows.map((row) => row.map(csvCell).join(';') + '\r\n').join('');
}

// ---------------------------------------------------------------- badge

const PREFERRED_FONTS = [
  'dejavusans-bold.ttf',
  'dejavusans.ttf',
  'notosans-bold.ttf',
  'notosans-regular.ttf',
  'liberationsans-bold.ttf',
  'liberationsans-regular.ttf',
  'arial bold.ttf',
  'arialbd.ttf',
  'arial.ttf',
  'arial unicode.ttf',
  'opensans-regular.ttf',
  'roboto-regular.ttf',
  'freesans.ttf',
];

function findFonts() {
  const directories = [
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    '/run/current-system/sw/share/X11/fonts',
    join(homedir(), '.fonts'),
    join(homedir(), '.local/share/fonts'),
    '/Library/Fonts',
    '/System/Library/Fonts',
    'C:\\Windows\\Fonts',
  ];
  const files = [];
  for (const directory of directories) {
    try {
      for (const file of readdirSync(directory, { recursive: true })) {
        if (/\.(ttf|otf)$/i.test(file) && !/italic|oblique|emoji|symbol|math|blank|lastresort|dingbat|icon/i.test(file)) {
          files.push(join(directory, file));
        }
      }
    } catch {
      // directory does not exist on this system
    }
  }
  const rank = (file) => {
    const index = PREFERRED_FONTS.indexOf(basename(file).toLowerCase());
    if (index >= 0) return index;
    return /sans.*regular/i.test(basename(file)) ? 100 : 200;
  };
  files.sort((a, b) => rank(a) - rank(b));
  return process.env.BADGE_FONT ? [process.env.BADGE_FONT, ...files] : files;
}

const fontFiles = findFonts();
const fontForName = new Map();

function fontCovers(file, text) {
  try {
    const probe = new PDFDocument({ autoFirstPage: false });
    const face = probe.font(file)._font.font;
    return Array.from(text).every((char) => face.hasGlyphForCodePoint(char.codePointAt(0)));
  } catch {
    return false; // unreadable or unsupported font file
  }
}

const inBuiltInFont = (char) => /[\x20-\x7e\xa0-\xffŒœŠšŽžŸƒ–—‘’‚“”„†‡•…‰‹›€™]/.test(char);

/** Chooses a font that has every letter of the name. */
function badgeFont(name) {
  if (!fontForName.has(name)) {
    let choice = { font: fontFiles.find((file) => fontCovers(file, name)), text: name };
    if (!choice.font) {
      const text = Array.from(name, (char) => (inBuiltInFont(char) ? char : toLatin(char))).join('');
      if (text !== name) {
        console.warn('No installed font covers a member name; its badge uses plain letters. Set BADGE_FONT.');
      }
      choice = { font: 'Helvetica-Bold', text };
    }
    fontForName.set(name, choice);
  }
  return fontForName.get(name);
}

function badgePdf(member) {
  return new Promise((resolve, reject) => {
    const mm = 72 / 25.4;
    const width = 90 * mm;
    const height = 55 * mm;
    const margin = 6 * mm;
    const inner = width - 2 * margin;
    const doc = new PDFDocument({
      size: [width, height],
      margin: 0,
      info: { Title: `Badge – ${member.name}`, Author: CLUB_NAME },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const club = badgeFont(CLUB_NAME);
    doc.rect(0, 0, width, 13 * mm).fill('#1f4e79');
    doc.fillColor('#ffffff').font(club.font).fontSize(12);
    doc.text(club.text, margin, 4.4 * mm, { width: inner, height: 14, align: 'center', ellipsis: true });

    // Largest size at which the whole name fits without splitting a word
    const { font, text } = badgeFont(member.name);
    const boxTop = 15 * mm;
    const boxHeight = 29 * mm;
    const options = { width: inner, align: 'center' };
    const words = text.split(' ');
    doc.fillColor('#111111').font(font);
    let size = 28;
    for (; size > 6; size -= 1) {
      doc.fontSize(size);
      const fits = words.every((word) => doc.widthOfString(word) < inner - 1);
      if (fits && doc.heightOfString(text, options) <= boxHeight) break;
    }
    doc.fontSize(size);
    const textHeight = Math.min(doc.heightOfString(text, options), boxHeight);
    doc.text(text, margin, boxTop + (boxHeight - textHeight) / 2, { ...options, height: boxHeight + 1 });

    doc.fillColor('#555555').font('Helvetica').fontSize(10);
    doc.text(`Member no. ${member.id}`, margin, 46.5 * mm, { width: inner, height: 14, align: 'center' });
    doc.end();
  });
}

// ---------------------------------------------------------------- pages

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="data:,">
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 2rem 1rem; background: #f3f5f8; color: #1b1f24;
         font: 1.0625rem/1.5 system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif; }
  main { max-width: 30rem; margin: 0 auto; padding: 2rem; background: #fff;
         border-radius: .75rem; box-shadow: 0 1px 4px #0003; overflow-wrap: anywhere; }
  h1 { margin: 0 0 1rem; font-size: 1.625rem; line-height: 1.25; }
  label { display: block; margin-top: 1rem; font-weight: 600; }
  input { width: 100%; margin-top: .25rem; padding: .625rem; font: inherit;
          border: 1px solid #6b7683; border-radius: .375rem; }
  input[aria-invalid] { border-color: #b3261e; }
  .error { margin: .25rem 0 0; color: #b3261e; }
  button { margin-top: 1.5rem; padding: .625rem 1.25rem; font: inherit; font-weight: 600;
           color: #fff; background: #1f4e79; border: 0; border-radius: .375rem; cursor: pointer; }
  a { color: #1f4e79; }
  :focus-visible { outline: 3px solid #f0a020; outline-offset: 2px; }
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

function formPage(values = {}, errors = {}) {
  const field = (id, label, attributes) => {
    const error = errors[id];
    return `<label for="${id}">${label}</label>
<input id="${id}" name="${id}" value="${escapeHtml(values[id] ?? '')}" required ${attributes}${
      error ? ` aria-invalid="true" aria-describedby="${id}-error"` : ''
    }>
${error ? `<p class="error" id="${id}-error" role="alert">${escapeHtml(error)}</p>` : ''}`;
  };
  return page(
    `Join ${CLUB_NAME}`,
    `<h1>Join ${escapeHtml(CLUB_NAME)}</h1>
<form method="post" action="/" accept-charset="utf-8">
${field('name', 'Full name', 'type="text" autocomplete="name" dir="auto" spellcheck="false"')}
${/* type="email" would refuse valid addresses with letters such as ü before the @ */ ''}${field(
      'email',
      'E-mail address',
      'type="text" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false"',
    )}
<button type="submit">Join</button>
</form>`,
  );
}

function welcomePage(member) {
  return page(
    `Welcome to ${CLUB_NAME}`,
    `<h1>Welcome, <span id="member-name" dir="auto">${escapeHtml(member.name)}</span>!</h1>
<p>You are now a member of ${escapeHtml(CLUB_NAME)}. Your member number is ${member.id}.</p>
<p>${
      member.mailed
        ? 'We have sent you a welcome mail.'
        : 'Your membership is saved, but we could not send your welcome mail.'
    }</p>
<p><a href="/members/${member.id}">Your public page</a></p>
<p><a href="/badges/${member.id}.pdf">Print your badge (PDF)</a></p>`,
  );
}

function memberPage(member) {
  return page(
    `${member.name} – ${CLUB_NAME}`,
    `<h1 dir="auto">${escapeHtml(member.name)}</h1>
<p>Member no. ${member.id} of ${escapeHtml(CLUB_NAME)}</p>
<p>Share this page: <a id="profile-link" href="${escapeHtml(profilePath(member))}">${escapeHtml(slugOf(member.name))}</a></p>`,
  );
}

const messagePage = (title, text) =>
  page(title, `<h1>${escapeHtml(title)}</h1>\n<p>${escapeHtml(text)}</p>\n<p><a href="/">Go to the start page</a></p>`);

// ---------------------------------------------------------------- server

function send(res, status, type, body, headers = {}) {
  const data = Buffer.from(body);
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(res.req.method === 'HEAD' ? undefined : data);
}

const sendHtml = (res, status, html, headers = {}) =>
  send(res, status, 'text/html; charset=utf-8', html, {
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...headers,
  });

const notFound = (res) => sendHtml(res, 404, messagePage('Not found', 'There is nothing at this address.'));

const redirect = (res, status, location) => send(res, status, 'text/plain; charset=utf-8', '', { Location: location });

/** Returns the request body, or null if it is too large. */
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
    else if (size > 20 * MAX_BODY) return null; // stop reading altogether
  }
  return size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8');
}

async function join_(req, res) {
  if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers['content-type'] ?? '')) {
    return sendHtml(res, 415, messagePage('Not supported', 'Please use the form to join.'));
  }
  const body = await readBody(req);
  if (body === null) {
    return sendHtml(res, 413, messagePage('Too large', 'That was more than the form can take.'), { Connection: 'close' });
  }

  const form = new URLSearchParams(body);
  const values = { name: form.get('name') ?? '', email: form.get('email') ?? '' };
  const name = cleanName(values.name);
  const email = parseEmail(values.email);
  const errors = {};

  if (!name) errors.name = 'Please enter your name.';
  else if (!/\p{L}/u.test(name)) errors.name = 'Please enter a name with at least one letter.';
  else if (name.length > MAX_NAME) errors.name = `Please use at most ${MAX_NAME} characters.`;

  if (!values.email.trim()) errors.email = 'Please enter your e-mail address.';
  else if (!email) errors.email = 'Please enter a complete e-mail address, like ana@example.org.';

  if (errors.name || errors.email) return sendHtml(res, 422, formPage(values, errors));
  if (members.some((m) => m.emailKey === email.key)) {
    return sendHtml(res, 409, formPage(values, { email: 'This e-mail address already belongs to a member.' }));
  }

  const member = { id: members.length + 1, name, email: email.address, emailKey: email.key, mailed: false };
  members.push(member);
  try {
    await sendWelcomeMail(member, email.ascii);
    member.mailed = true;
  } catch (error) {
    console.error(`Welcome mail for member ${member.id} failed:`, error);
  }
  // Redirect, so that reloading the welcome page does not send the form again
  return redirect(res, 303, `/welcome/${member.id}`);
}

async function handle(req, res) {
  const path = req.url.split('?')[0];

  if (req.method === 'POST' && path === '/') return join_(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendHtml(res, 405, messagePage('Not allowed', 'This address does not accept that request.'), {
      Allow: path === '/' ? 'GET, HEAD, POST' : 'GET, HEAD',
    });
  }

  if (path === '/') return sendHtml(res, 200, formPage());
  if (path === '/api/members') {
    const list = members.map(({ id, name, email }) => ({ id, name, email }));
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(list));
  }
  if (path === '/members.csv') {
    return send(res, 200, 'text/csv; charset=utf-8', membersCsv(), {
      'Content-Disposition': 'attachment; filename="members.csv"',
    });
  }

  let match = /^\/welcome\/([1-9]\d*)$/.exec(path);
  if (match) {
    const member = members[match[1] - 1];
    return member ? sendHtml(res, 200, welcomePage(member)) : notFound(res);
  }

  match = /^\/badges\/([1-9]\d*)\.pdf$/.exec(path);
  if (match) {
    const member = members[match[1] - 1];
    if (!member) return notFound(res);
    return send(res, 200, 'application/pdf', await badgePdf(member), {
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  }

  match = /^\/members\/([1-9]\d*)(?:\/([^/]*))?$/.exec(path);
  if (match) {
    const member = members[match[1] - 1];
    if (!member) return notFound(res);
    // The number finds the member; a mistyped name part still leads to the right page
    if (match[2] !== undefined && `/members/${member.id}/${match[2]}` !== profilePath(member)) {
      let slug;
      try {
        slug = decodeURIComponent(match[2]);
      } catch {
        slug = null;
      }
      if (slug !== slugOf(member.name)) return redirect(res, 302, profilePath(member));
    }
    return sendHtml(res, 200, memberPage(member));
  }

  return notFound(res);
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error(`${req.method} ${req.url} failed:`, error);
    if (res.headersSent || res.destroyed) res.destroy();
    else sendHtml(res, 500, messagePage('Something went wrong', 'Please try again in a moment.'));
  });
});

server.listen(PORT, () => {
  console.log(`Listening on http://localhost:${server.address().port}`);
  if (fontFiles.length === 0) {
    console.warn('No fonts found: badges can only show Western European letters. Install a font or set BADGE_FONT.');
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
