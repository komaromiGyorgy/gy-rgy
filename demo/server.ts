// A small membership app that keeps everything in memory, with mistakes people really make.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';

interface Member {
  id: number;
  name: string;
  email: string;
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const html = (title: string, body: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>${body}</html>`;

const joinPage = html('Join the club', `<form method="post" action="/join">
  <p><label>Name <input id="name" name="name" required></label></p>
  <p><label>E-mail <input id="email" name="email" type="email" required></label></p>
  <button>Join</button>
</form>`);

function welcomeMail(member: Member): Buffer {
  const head = [
    'From: Club <club@example.test>',
    `To: =?UTF-8?B?${Buffer.from(member.name).toString('base64')}?= <${member.email}>`,
    'Subject: Welcome to the club',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=iso-8859-1',
    'Content-Transfer-Encoding: 8bit',
    '',
    '',
  ].join('\r\n');
  const body = `Dear ${member.name},\r\n\r\nyour membership is confirmed.\r\n`;
  // The mistake: latin1 keeps one byte of every letter, whatever the letter is.
  return Buffer.concat([Buffer.from(head, 'ascii'), Buffer.from(body, 'latin1')]);
}

// The mistake: everything outside a to z becomes a hyphen.
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

function badge(member: Member, response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'application/pdf' });
  const doc = new PDFDocument({ size: [300, 190] });
  doc.pipe(response);
  // The mistake: a built-in font has no place for most of the world's letters.
  doc.font('Helvetica').fontSize(14).text('Member badge', 24, 30);
  doc.fontSize(24).text(member.name, 24, 80, { lineBreak: false });
  doc.end();
}

async function body(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/** Starts the app on a free port. Welcome mails are written into `mailFolder` as .eml files. */
export async function start(mailFolder: string): Promise<{ url: string; close: () => Promise<void> }> {
  mkdirSync(mailFolder, { recursive: true });
  const members = new Map<string, Member>();

  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, 'http://demo');
    const send = (status: number, type: string, content: string) => {
      response.writeHead(status, { 'content-type': `${type}; charset=utf-8` });
      response.end(content);
    };
    if (request.method === 'GET' && pathname === '/') return send(200, 'text/html', joinPage);
    if (request.method === 'POST' && pathname === '/join') {
      const fields = new URLSearchParams(await body(request));
      const member = { id: members.size + 1, name: fields.get('name') ?? '', email: fields.get('email') ?? '' };
      // The address becomes a file name, so only plain ones are taken.
      if (!member.name || !/^[\w.-]+@example\.test$/.test(member.email)) return send(400, 'text/plain', 'bad request');
      members.set(member.email, member);
      writeFileSync(join(mailFolder, `${member.email}.eml`), welcomeMail(member));
      response.writeHead(303, { location: `/welcome?email=${encodeURIComponent(member.email)}` });
      return response.end();
    }
    if (pathname === '/members.csv') {
      const rows = [...members.values()].map((m) => [String(m.id), m.name, m.email].map(quote).join(','));
      // The mistake: UTF-8 without a byte order mark.
      return send(200, 'text/csv', ['id,name,email', ...rows, ''].join('\r\n'));
    }
    const member = members.get(searchParams.get('email') ?? '');
    if (!member) return send(404, 'text/plain', 'not found');
    if (pathname === '/welcome') {
      return send(200, 'text/html', html('Welcome', `<p>You are in, <strong id="member-name">${escape(member.name)}</strong>.</p>`));
    }
    if (pathname === '/api/member') return send(200, 'application/json', JSON.stringify(member));
    if (pathname === '/member') {
      const link = slug(member.name);
      return send(200, 'text/html', html(escape(member.name), `<p>Profile link: <a id="profile-link" href="/m/${link}">${link}</a></p>`));
    }
    if (pathname === '/badge.pdf') return badge(member, response);
    send(404, 'text/plain', 'not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}
