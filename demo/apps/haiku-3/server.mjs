// Club membership app: one file, in-memory storage.
//
// Environment:
//   PORT        port to listen on (default 3000)
//   MAIL_DIR    folder for welcome mails as .eml files (default ./mail)
//   MAIL_FROM   sender address on welcome mails (default membership@example.test)
//   CLUB_NAME   club name shown on pages, badges and mails (default "The Club")
//   PUBLIC_URL  base URL used in shared profile links (default: from the Host header)
//
// Run: node server.mjs   (Node 22; the only dependency is pdfkit)

import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT) || 3000;
const MAIL_DIR = process.env.MAIL_DIR || path.resolve('mail');
const MAIL_FROM = process.env.MAIL_FROM || 'membership@example.test';
const CLUB_NAME = process.env.CLUB_NAME || 'The Club';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');

// In-memory state. Ids are sequential and members are never deleted, so
// id = position in the array + 1.
const members = []; // { id, name, email }
const emails = new Set(); // lowercase addresses that are taken or being registered

// ---------- helpers ----------

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(body);
}

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} - ${esc(CLUB_NAME)}</title>
<style>
body{font-family:system-ui,sans-serif;max-width:36rem;margin:2rem auto;padding:0 1rem;line-height:1.5}
label{display:block;margin-top:1rem}
input{display:block;width:100%;margin:.25rem 0;padding:.5rem;box-sizing:border-box}
button{margin-top:1rem;padding:.5rem 1.25rem}
.error{color:#b00020}
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

function html(res, status, title, body) {
  send(res, status, 'text/html; charset=utf-8', page(title, body));
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let failed = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new HttpError(413, 'Request too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

// Basic, deliberately strict checks. Restricting the address to ASCII letters,
// digits and . _ % + - also means it is always safe to use as a file name.
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

function validate(rawName, rawEmail) {
  const name = rawName.replace(/\s+/g, ' ').trim();
  const email = rawEmail.trim().toLowerCase();

  if (name.length < 2 || name.length > 100 || !/\p{L}/u.test(name)) {
    return { error: 'Please enter your full name (2 to 100 characters).' };
  }
  if (
    email.length > 254 ||
    !EMAIL_RE.test(email) ||
    email.includes('..') ||
    /^\.|\.@/.test(email)
  ) {
    return { error: 'Please enter a valid e-mail address.' };
  }
  return { name, email };
}

// Readable part of a profile address, e.g. "Łukasz Żółć" -> "lukasz-zolc".
const SPECIAL = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i' };

function slugify(name) {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // strip accents
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (c) => SPECIAL[c])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return slug || 'member';
}

function findMember(idText) {
  const id = Number(idText);
  return members.find((m) => m.id === id);
}

// ---------- pages ----------

function joinForm({ name = '', email = '', error = '' } = {}) {
  return `<h1>Join ${esc(CLUB_NAME)}</h1>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/join">
  <label for="name">Full name</label>
  <input id="name" name="name" type="text" required maxlength="100" autocomplete="name" value="${esc(name)}">
  <label for="email">E-mail address</label>
  <input id="email" name="email" type="email" required maxlength="254" autocomplete="email" value="${esc(email)}">
  <button type="submit">Join</button>
</form>`;
}

function welcome(member) {
  return `<h1>Welcome, <span id="member-name">${esc(member.name)}</span>!</h1>
<p>Your membership is confirmed and a welcome e-mail has been sent to ${esc(member.email)}.</p>
<p>Your member number is ${member.id}.</p>
<p><a href="/members/${member.id}">Your public profile</a> &middot; <a href="/badges/${member.id}.pdf">Your badge (PDF)</a></p>`;
}

function profile(req, res, member) {
  if (!member) return html(res, 404, 'Not found', '<h1>Member not found</h1>');

  const base = PUBLIC_URL || `http://${req.headers.host || 'localhost'}`;
  const slug = slugify(member.name);
  const address = `${base}/members/${member.id}/${slug}`;

  html(res, 200, member.name, `<h1>${esc(member.name)}</h1>
<p>Member no. ${member.id}</p>
<p>Share this profile: <a id="profile-link" href="${esc(address)}">${esc(slug)}</a></p>`);
}

// ---------- API, CSV, badge ----------

function csv(res) {
  // Cells that start with a formula character are prefixed so Excel does not run them.
  const cell = (value) => {
    let s = String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  // Semicolon separator: Excel in most European locales expects it.
  // UTF-8 BOM so Excel reads accented names correctly.
  const lines = ['id;name;email', ...members.map((m) => [m.id, cell(m.name), cell(m.email)].join(';'))];
  send(res, 200, 'text/csv; charset=utf-8', '\uFEFF' + lines.join('\r\n') + '\r\n', {
    'Content-Disposition': 'attachment; filename="members.csv"',
  });
}

function badge(res, member) {
  if (!member) return html(res, 404, 'Not found', '<h1>Member not found</h1>');

  // Standard PDF fonts only cover Western European (WinAnsi) characters.
  // Names with other scripts or characters outside that set need an embedded TTF font.
  const doc = new PDFDocument({ size: [288, 180], margin: 16, info: { Title: `Badge ${member.id}` } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  doc.on('error', (err) => {
    console.error(err);
    if (!res.headersSent) html(res, 500, 'Error', '<h1>Could not create badge</h1>');
  });
  doc.on('end', () => {
    send(res, 200, 'application/pdf', Buffer.concat(chunks), {
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  });

  doc.font('Helvetica-Bold').fontSize(10).text(CLUB_NAME, { align: 'center' });
  doc.moveDown(1.5);
  doc.font('Helvetica-Bold').fontSize(member.name.length > 22 ? 15 : 22).text(member.name, { align: 'center' });
  doc.moveDown(0.8);
  doc.font('Helvetica').fontSize(9).text(`Member no. ${member.id}`, { align: 'center' });
  doc.end();
}

// ---------- mail ----------

// Writes the welcome message as a complete .eml file: <MAIL_DIR>/<address>.eml
async function writeWelcomeMail({ name, email }) {
  const domain = MAIL_FROM.split('@')[1] || 'localhost';
  const encodeHeader = (s) => `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;

  const body =
    `Dear ${name},\r\n\r\n` +
    `Welcome to ${CLUB_NAME}! Your membership is confirmed.\r\n\r\n` +
    `With kind regards,\r\nThe ${CLUB_NAME} team\r\n`;

  const headers = [
    `From: ${MAIL_FROM}`,
    `To: ${email}`,
    `Subject: ${encodeHeader(`Welcome to ${CLUB_NAME}`)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  const encodedBody = Buffer.from(body, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
  const eml = headers.join('\r\n') + '\r\n\r\n' + encodedBody;

  await mkdir(MAIL_DIR, { recursive: true });
  await writeFile(path.join(MAIL_DIR, `${email}.eml`), eml, 'utf8');
}

// ---------- routing ----------

async function join(req, res) {
  let raw;
  try {
    raw = await readBody(req, 8 * 1024);
  } catch (err) {
    if (err instanceof HttpError) return html(res, err.status, 'Error', '<h1>Request too large</h1>');
    throw err;
  }

  const params = new URLSearchParams(raw);
  const rawName = params.get('name') ?? '';
  const rawEmail = params.get('email') ?? '';

  const checked = validate(rawName, rawEmail);
  if (checked.error) {
    return html(res, 400, 'Join', joinForm({ name: rawName, email: rawEmail, error: checked.error }));
  }

  const { name, email } = checked;
  if (emails.has(email)) {
    return html(res, 409, 'Join', joinForm({
      name: rawName,
      email: rawEmail,
      error: 'This e-mail address is already a member.',
    }));
  }

  // Reserve the address before the async mail write so two requests cannot register it twice.
  emails.add(email);
  try {
    await writeWelcomeMail({ name, email });
  } catch (err) {
    emails.delete(email);
    console.error('Could not write welcome mail:', err);
    return html(res, 500, 'Error', '<h1>Something went wrong</h1><p>Please try again later.</p>');
  }

  const member = { id: members.length + 1, name, email };
  members.push(member);
  html(res, 201, 'Welcome', welcome(member));
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (req.method === 'POST' && p === '/join') return join(req, res);

  if (req.method !== 'GET') {
    return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed', { Allow: 'GET, POST' });
  }

  if (p === '/') return html(res, 200, 'Join', joinForm());

  if (p === '/api/members') {
    return send(
      res,
      200,
      'application/json; charset=utf-8',
      JSON.stringify(members.map(({ id, name, email }) => ({ id, name, email }))),
    );
  }

  if (p === '/members.csv') return csv(res);

  // /members/1 and /members/1/<readable-name> both show the profile.
  let m = p.match(/^\/members\/(\d+)(?:\/[^/]*)?$/);
  if (m) return profile(req, res, findMember(m[1]));

  m = p.match(/^\/badges\/(\d+)\.pdf$/);
  if (m) return badge(res, findMember(m[1]));

  html(res, 404, 'Not found', '<h1>Not found</h1>');
}

http
  .createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) html(res, 500, 'Error', '<h1>Something went wrong</h1>');
      else res.end();
    });
  })
  .listen(PORT, () => {
    console.log(`${CLUB_NAME} membership app listening on port ${PORT}`);
  });
