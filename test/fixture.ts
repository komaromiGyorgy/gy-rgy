// What several tests need: a server whose answers a test sets, and files that are broken the way old code breaks them.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import PDFDocument from 'pdfkit';

export interface Served {
  url: string;
  /** Sets the answer for one path. */
  reply(path: string, type: string, body: string | Buffer, status?: number): void;
  close(): void;
}

export async function serve(): Promise<Served> {
  const answers = new Map<string, [number, string, string | Buffer]>();
  const server = createServer((request, response) => {
    const [status, type, body] = answers.get(new URL(request.url!, 'http://x').pathname) ?? [404, 'text/plain', 'no'];
    response.writeHead(status, { 'content-type': type });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    reply: (path, type, body, status = 200) => answers.set(path, [status, type, body]),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** A welcome mail whose text was written with latin1, which keeps one byte of every letter, whatever the letter is. */
export const latin1Mail = (name: string): Buffer => Buffer.from([
  'To: <member@example.test>',
  'Subject: Welcome to the club',
  'Content-Type: text/plain; charset=iso-8859-1',
  'Content-Transfer-Encoding: 8bit',
  '',
  `Dear ${name},`,
  '',
  'your membership is confirmed.',
  '',
].join('\r\n'), 'latin1');

/** A member list in UTF-8 that does not say so: it has no byte order mark. */
export const bareCsv = (...members: [name: string, email: string][]): string =>
  ['id,name,email', ...members.map((member, i) => [i + 1, ...member].join(',')), ''].join('\r\n');

export async function drawn(draw: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  const doc = new PDFDocument({ size: [400, 200] });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const done = new Promise((resolve) => doc.on('end', resolve));
  draw(doc);
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

/** The rows of the table in docs/faults.md: a fault, a name, and what the fault makes of it. */
export function faultTable(): { title: string; right: string; seen: string }[] {
  const text = readFileSync(new URL('../docs/faults.md', import.meta.url), 'utf8');
  return [...text.matchAll(/^\| ([^|]+) \| `([^`]+)` \| `([^`]+)`[^|]* \|/gm)].map(([, title, right, seen]) =>
    // Stored differently looks the same in the table, so it is made here.
    ({ title: title.trim(), right, seen: seen === right ? right.normalize('NFD') : seen }));
}
