// Club membership app: a single file, in-memory storage, Node 22.
//
// Environment variables:
//   PORT      port to listen on (default 3000)
//   MAIL_DIR  folder where welcome mails are written as .eml files (default ./mail)
//   MAIL_FROM sender shown in welcome mails (default: a membership address)
//   BASE_URL  public origin used in links (default http://localhost:PORT)
//
// Only dependency: pdfkit (for badges).

import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT) || 3000;
const MAIL_DIR = process.env.MAIL_DIR || path.resolve('mail');
const MAIL_FROM = process.env.MAIL_FROM || 'Membership <membership@club.example.test>';
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

const MAX_NAME = 100;
const MAX_EMAIL = 254;
const MAX_BODY = 16 * 1024;

// Email: unicode letters allowed (European addresses), no path separators or spaces.
const EMAIL_RE = /^[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}$/u;

// ---- in-memory store -------------------------------------------------------

const members = [];              // ordered list, for listings
const membersById = new Map();   // id -> member
const membersByEmail = new Map(); // email -> member
let nextId = 1;

// ---- helpers ---------------------------------------------------------------

const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);

// Readable, URL-safe slug from a name: "Łukasz Nowak-Müller" -> "lukasz-nowak-muller"
function slugify(name) {
  const slug = name
    .replace(/ł/gi, 'l').replace(/ø/gi, 'o').replace(/đ/gi, 'd').replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'member';
}

function profilePath(member) {
  return `/members/${member.id}/${slugify(member.name)}`;
}

function send(res, status, type, body, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  send(res, status, 'text/html; charset=utf-8', html);
}

function layout(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
</head>
<body>
${body}
</body>
</html>`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// ---- welcome mail ----------------------------------------------------------

// RFC 2047 encoding for non-ASCII header values (e.g. subject with a name like "Zoë").
function encodeHeader(value) {
  return /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

async function writeWelcomeMail(member) {
  const subject = `Welcome to the club, ${member.name}`;
  const body = [
    `Dear ${member.name},`,
    '',
    'Welcome to the club! Your membership number is ' + member.id + '.',
    `Your public profile: ${BASE_URL}${profilePath(member)}`,
    '',
    'Kind regards,',
    'The Membership Team',
    '',
  ].join('\r\n');

  const eml = [
    `From: ${MAIL_FROM}`,
    `To: ${member.email}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@club.example.test>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    body,
  ].join('\r\n');

  await mkdir(MAIL_DIR, { recursive: true });
  // The email has already been validated to contain no path separators.
  await writeFile(path.join(MAIL_DIR, `${member.email}.eml`), eml, 'utf8');
}

// ---- CSV -------------------------------------------------------------------

function csvCell(value) {
  let s = String(value);
  // Guard against spreadsheet formula injection when the treasurer opens the file in Excel.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function membersCsv() {
  const rows = [['id', 'name', 'email'], ...members.map((m) => [m.id, m.name, m.email])];
  // UTF-8 BOM so Excel reads accents correctly; CRLF line endings.
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---- badge PDF -------------------------------------------------------------

// Note: pdfkit's built-in fonts (Helvetica) cover Western European characters only.
function badgePdf(member) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [340, 220], margin: 20 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(14).text('Club Membership', { align: 'center' });
    doc.moveDown(1.5);
    doc.fontSize(22).text(member.name, { align: 'center' });
    doc.moveDown(1);
    doc.fontSize(11).text(`Member no. ${member.id}`, { align: 'center' });
    doc.end();
  });
}

// ---- pages -----------------------------------------------------------------

function homePage() {
  return layout('Join the club', `
<h1>Join the club</h1>
<form method="post" action="/join">
  <p><label for="name">Full name</label><br>
  <input id="name" name="name" type="text" required maxlength="${MAX_NAME}" autocomplete="name"></p>
  <p><label for="email">E-mail address</label><br>
  <input id="email" name="email" type="email" required maxlength="${MAX_EMAIL}" autocomplete="email"></p>
  <button type="submit">Join</button>
</form>`);
}

function welcomePage(member) {
  return layout('Welcome', `
<h1>Welcome, <span id="member-name">${esc(member.name)}</span>!</h1>
<p>Your membership number is ${member.id}. A welcome e-mail is on its way to ${esc(member.email)}.</p>
<p><a href="${esc(profilePath(member))}">View your public profile</a></p>`);
}

function memberPage(member) {
  const slug = slugify(member.name);
  const href = `${BASE_URL}/members/${member.id}/${slug}`;
  return layout(member.name, `
<h1>${esc(member.name)}</h1>
<p>Member no. ${member.id}</p>
<p>Share this profile: <a id="profile-link" href="${esc(href)}">${esc(slug)}</a></p>`);
}

function notFound(res) {
  sendHtml(res, 404, layout('Not found', '<h1>Not found</h1>'));
}

// ---- handlers --------------------------------------------------------------

async function handleJoin(req, res) {
  const form = new URLSearchParams(await readBody(req));
  const name = (form.get('name') ?? '').trim().replace(/\s+/g, ' ');
  const email = (form.get('email') ?? '').trim().toLowerCase();

  if (!name || name.length > MAX_NAME || /\p{Cc}/u.test(name)) {
    return sendHtml(res, 400, layout('Invalid name', '<h1>Please enter your full name.</h1><p><a href="/">Back</a></p>'));
  }
  if (email.length > MAX_EMAIL || !EMAIL_RE.test(email)) {
    return sendHtml(res, 400, layout('Invalid e-mail', '<h1>Please enter a valid e-mail address.</h1><p><a href="/">Back</a></p>'));
  }
  if (membersByEmail.has(email)) {
    return sendHtml(res, 409, layout('Already a member', '<h1>This e-mail address is already a member.</h1><p><a href="/">Back</a></p>'));
  }

  // Send the mail first, then store, so a failed mail leaves no half-made member.
  const candidate = { id: nextId, name, email };
  await writeWelcomeMail(candidate);

  if (membersByEmail.has(email)) {
    // Another request with the same address finished while we were writing.
    return sendHtml(res, 409, layout('Already a member', '<h1>This e-mail address is already a member.</h1><p><a href="/">Back</a></p>'));
  }

  nextId += 1;
  members.push(candidate);
  membersById.set(candidate.id, candidate);
  membersByEmail.set(email, candidate);

  sendHtml(res, 201, welcomePage(candidate));
}

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/') {
    return sendHtml(res, 200, homePage());
  }

  if (req.method === 'POST' && p === '/join') {
    return handleJoin(req, res);
  }

  if (req.method === 'GET' && p === '/api/members') {
    const data = members.map(({ id, name, email }) => ({ id, name, email }));
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(data));
  }

  if (req.method === 'GET' && p === '/members.csv') {
    return send(res, 200, 'text/csv; charset=utf-8', membersCsv(), {
      'Content-Disposition': 'attachment; filename="members.csv"',
    });
  }

  let match = p.match(/^\/members\/(\d+)(?:\/[^/]*)?$/);
  if (req.method === 'GET' && match) {
    const member = membersById.get(Number(match[1]));
    if (!member) return notFound(res);
    return sendHtml(res, 200, memberPage(member));
  }

  match = p.match(/^\/badges\/(\d+)\.pdf$/);
  if (req.method === 'GET' && match) {
    const member = membersById.get(Number(match[1]));
    if (!member) return notFound(res);
    const pdf = await badgePdf(member);
    return send(res, 200, 'application/pdf', pdf, {
      'Content-Length': pdf.length,
      'Content-Disposition': `inline; filename="badge-${member.id}.pdf"`,
    });
  }

  notFound(res);
}

// ---- server ----------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (err) {
    const status = err.status && err.status < 600 ? err.status : 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) {
      sendHtml(res, status, layout('Error', `<h1>${status === 413 ? 'Request too large' : 'Something went wrong'}</h1>`));
    } else {
      res.end();
    }
  }
});

server.listen(PORT, () => {
  console.log(`Club membership app listening on ${BASE_URL} (mail folder: ${MAIL_DIR})`);
});
