// Club membership app: one file, in-memory storage, Node 22.
// Usage: PORT=3000 MAIL_DIR=./mail node server.mjs
// The only dependency is pdfkit (used for member badges).

import http from 'node:http';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT) || 3000;
const MAIL_DIR = process.env.MAIL_DIR || path.resolve('mail');
const CLUB_NAME = 'Club Membership';
const MAIL_FROM = 'membership@club.example.test';
const MESSAGE_ID_DOMAIN = 'club.example.test';

// ---------- in-memory state ----------

const members = []; // { id, name, email }
let nextId = 1;
const pendingEmails = new Set(); // emails whose welcome mail is being written

// ---------- helpers ----------

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// Readable, ASCII-only slug for public profile addresses.
const LETTER_MAP = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'ł': 'l', 'þ': 'th', 'ı': 'i' };

function slugify(name) {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[ßæœøđðłþı]/g, (c) => LETTER_MAP[c])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'member';
}

function send(res, status, type, body, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function html(res, status, title, bodyHtml) {
  const doc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
</head>
<body>
${bodyHtml}
</body>
</html>
`;
  send(res, status, 'text/html; charset=utf-8', doc);
}

function notFound(res) {
  send(res, 404, 'text/plain; charset=utf-8', 'Not Found');
}

function findMember(idText) {
  const id = Number(idText);
  return members.find((m) => m.id === id);
}

function readBody(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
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

// Quoted-printable encoding keeps ASCII readable and escapes UTF-8 bytes.
function quotedPrintable(text) {
  const lines = [];
  for (const line of text.split('\r\n')) {
    let current = '';
    for (const byte of Buffer.from(line, 'utf8')) {
      const token = (byte >= 33 && byte <= 126 && byte !== 61) || byte === 32 || byte === 9
        ? String.fromCharCode(byte)
        : '=' + byte.toString(16).toUpperCase().padStart(2, '0');
      if (current.length + token.length > 75) {
        lines.push(current + '=');
        current = '';
      }
      current += token;
    }
    // Trailing whitespace must be encoded so it survives transport.
    current = current.replace(/[ \t]$/, (c) => '=' + c.charCodeAt(0).toString(16).toUpperCase());
    lines.push(current);
  }
  return lines.join('\r\n');
}

async function writeWelcomeMail({ name, email }) {
  const body = [
    `Dear ${name},`,
    '',
    'Welcome to the club! We are glad to have you with us.',
    '',
    'With kind regards,',
    'The membership team',
    '',
  ].join('\r\n');

  const eml = [
    `From: ${CLUB_NAME} <${MAIL_FROM}>`,
    `To: ${email}`,
    'Subject: Welcome to the club',
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${MESSAGE_ID_DOMAIN}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintable(body),
    '',
  ].join('\r\n');

  await fs.mkdir(MAIL_DIR, { recursive: true });
  // Email is validated to contain only [a-z0-9._%+-] and dots/hyphens in the domain, so it is a safe filename.
  await fs.writeFile(path.join(MAIL_DIR, `${email}.eml`), eml, 'utf8');
}

// CSV for Excel: BOM for UTF-8 detection, semicolons for European locales,
// and a leading apostrophe on cells that could be read as formulas.
function csvCell(value) {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function membersCsv() {
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

function badgePdf(member) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [283.46, 198.43], // 10 cm x 7 cm
      margin: 20,
      info: { Title: `Membership badge ${member.id}` },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(8, 8, 267.46, 182.43).stroke();
    doc.font('Helvetica-Bold').fontSize(12).text(CLUB_NAME, { align: 'center' });
    doc.moveDown(1.5);
    doc.font('Helvetica-Bold').fontSize(22).text(member.name, { align: 'center' });
    doc.moveDown(1);
    doc.font('Helvetica').fontSize(10).text(`Member no. ${member.id}`, { align: 'center' });
    doc.end();
  });
}

// ---------- pages ----------

function formPage() {
  return `<main>
<h1>Join the club</h1>
<form method="post" action="/members">
  <p><label for="name">Full name</label><br>
  <input id="name" name="name" type="text" required maxlength="100" autocomplete="name"></p>
  <p><label for="email">E-mail address</label><br>
  <input id="email" name="email" type="email" required maxlength="254" autocomplete="email"></p>
  <p><button type="submit">Join</button></p>
</form>
</main>`;
}

function welcomePage(member) {
  return `<main>
<h1>Welcome, <span id="member-name">${esc(member.name)}</span>!</h1>
<p>Your member number is ${member.id}. A welcome e-mail is on its way to you.</p>
<p><a href="/members/${member.id}/${esc(slugify(member.name))}">Your public profile</a></p>
<p><a href="/">Back to the form</a></p>
</main>`;
}

function profilePage(member) {
  const slug = slugify(member.name);
  return `<main>
<h1>${esc(member.name)}</h1>
<p>Member no. ${member.id}</p>
<p>Share this profile: <a id="profile-link" href="/members/${member.id}/${esc(slug)}">${esc(slug)}</a></p>
</main>`;
}

// ---------- handlers ----------

async function joinClub(req, res) {
  let form;
  try {
    form = new URLSearchParams(await readBody(req));
  } catch (err) {
    return html(res, err.status || 400, 'Request error', `<main><p>Could not read the form.</p></main>`);
  }

  const name = (form.get('name') || '').trim();
  const email = (form.get('email') || '').trim().toLowerCase();

  if (!name || name.length > 100 || CONTROL_RE.test(name)) {
    return html(res, 400, 'Invalid name', `<main><p>Please enter your full name (1 to 100 characters).</p><p><a href="/">Back</a></p></main>`);
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return html(res, 400, 'Invalid e-mail', `<main><p>Please enter a valid e-mail address.</p><p><a href="/">Back</a></p></main>`);
  }
  if (pendingEmails.has(email) || members.some((m) => m.email === email)) {
    return html(res, 409, 'Already a member', `<main><p>This e-mail address is already registered.</p><p><a href="/">Back</a></p></main>`);
  }

  pendingEmails.add(email);
  try {
    // Write the mail first so a failure does not leave a member without a welcome message.
    await writeWelcomeMail({ name, email });
    const member = { id: nextId++, name, email };
    members.push(member);
    html(res, 201, 'Welcome', welcomePage(member));
  } catch (err) {
    console.error('Failed to join:', err);
    html(res, 500, 'Server error', `<main><p>Something went wrong. Please try again.</p></main>`);
  } finally {
    pendingEmails.delete(email);
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (p === '/members') {
    if (req.method === 'POST') return joinClub(req, res);
    return send(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'POST' });
  }

  if (req.method !== 'GET') {
    return send(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET' });
  }

  if (p === '/') {
    return html(res, 200, 'Join the club', formPage());
  }

  if (p === '/api/members') {
    const body = JSON.stringify(members.map(({ id, name, email }) => ({ id, name, email })));
    return send(res, 200, 'application/json; charset=utf-8', body);
  }

  if (p === '/members.csv') {
    return send(res, 200, 'text/csv; charset=utf-8', membersCsv(), {
      'Content-Disposition': 'attachment; filename="members.csv"',
    });
  }

  const profile = p.match(/^\/members\/(\d+)(?:\/[^/]*)?$/);
  if (profile) {
    const member = findMember(profile[1]);
    if (!member) return notFound(res);
    return html(res, 200, `${member.name} - ${CLUB_NAME}`, profilePage(member));
  }

  const badge = p.match(/^\/badges\/(\d+)\.pdf$/);
  if (badge) {
    const member = findMember(badge[1]);
    if (!member) return notFound(res);
    const pdf = await badgePdf(member);
    return send(res, 200, 'application/pdf', pdf, {
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  }

  return notFound(res);
}

// ---------- server ----------

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) {
      send(res, 500, 'text/plain; charset=utf-8', 'Internal Server Error');
    } else {
      res.end();
    }
  });
});

server.listen(PORT, () => {
  console.log(`Membership app listening on port ${PORT}`);
});
