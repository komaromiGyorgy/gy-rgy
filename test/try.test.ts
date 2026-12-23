// gy-rgy try: no server and no config, only the functions of a project.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Result } from '../src/run.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
mkdirSync(join(root, '.tmp'), { recursive: true });
const temp = mkdtempSync(join(root, '.tmp', 'try-'));
after(() => rmSync(temp, { recursive: true, force: true }));

let files = 0;
/** Writes a module and runs `gy-rgy try` on it. */
function attempt(source: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const file = join(temp, `names-${++files}.js`);
  writeFileSync(file, source);
  return tool('try', relative(root, file), ...args);
}
function tool(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, ['src/cli.ts', ...args], { cwd: root }, (error, out, err) => {
      resolve({ code: error ? Number(error.code) : 0, out, err });
    });
  });
}
/** What became of one name in each function, by the name of the function. */
async function each(name: string, source: string) {
  const { out, err } = await attempt(source, '--names', name, '--json');
  assert.ok(out, err);
  const [{ stops }] = JSON.parse(out) as Result[];
  return Object.fromEntries(stops.map((s) => [s.title, s.error ?? (s.whole ? 'whole' : s.steps.map((step) => step.id).join() || s.seen)]));
}

test('every function gets one person after the other, and what it returns is read', async () => {
  const { code, out } = await attempt(`
    export const slug = (person) => person.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    export const label = (person) => person.name;
    export const maximum = 40;
  `, '--names', 'Komáromi György,Annelies van der Berg');
  assert.equal(code, 1);
  assert.match(out, /^1 of 2 names came out whole\.\n\nKomáromi György\n {2}slug {3}kom-romi-gy-rgy {9}Letters lost in a link: á, ö\n\nAnnelies van der Berg {2}whole at every stop\n/);
  // an export that is not a function is no stop
  assert.doesNotMatch(out, /maximum/);
});

test('without --names the twelve people go through', async () => {
  const { code, out } = await attempt('export const label = (person) => person.name;');
  assert.deepEqual([code, out.split('\n')[0]], [0, '12 of 12 names came out whole.']);
});

test('a function gets the name, both its parts and an address, and nothing else', async () => {
  const { out } = await attempt('export const told = (...given) => { throw new Error(JSON.stringify(given)); };', '--names', 'Ana María Pop', '--json');
  assert.deepEqual(JSON.parse((JSON.parse(out) as Result[])[0].stops[0].error!), [
    { name: 'Ana María Pop', given: 'Ana María', family: 'Pop', email: 'person-13@example.test' },
  ]);
});

test('what comes back says how it is read: a PDF, a mail, a link, a page or text', async () => {
  const found = await each('Erdős Győző', `
    import PDFDocument from 'pdfkit';
    export const badge = ({ name }) => new Promise((resolve) => {
      const doc = new PDFDocument();
      const parts = [];
      doc.on('data', (part) => parts.push(part)).on('end', () => resolve(Buffer.concat(parts)));
      doc.text(name).end();
    });
    export const badgeAsText = async (person) => (await badge(person)).toString('latin1');
    export const mail = ({ name, email }) => [
      'To: ' + email, 'Subject: Welcome', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64', '', Buffer.from('Dear ' + name).toString('base64')].join('\\r\\n');
    export const mailBytes = (person) => Buffer.from(mail(person));
    export const mailHeader = ({ name }) => 'Subject: =?UTF-8?Q?Dear_' + name.replaceAll('ő', '=C5=91').replace(' ', '_') + '?=\\nTo: x@example.test\\n\\nhello';
    export const brokenMail = ({ name }) => Buffer.from('MIME-Version: 1.0\\r\\nContent-Type: text/plain; charset=iso-8859-1\\r\\n\\r\\nDear ' + name, 'latin1');
    export const slug = ({ name }) => name.normalize('NFD').replace(/\\p{M}/gu, '').toLowerCase().replace(' ', '-');
    export const address = (person) => 'https://example.test/members/1/' + slug(person);
    export const path = ({ name }) => '/m/' + encodeURIComponent(name);
    export const careless = ({ name }) => '/m/' + name.toLowerCase().replace(/[^a-z]/g, '');
    export const page = ({ name }) => '<!doctype html><title>Hi</title><p>Hello ' + name.replaceAll('ő', '&#337;') + '</p>';
    export const list = ({ name }) => Buffer.from('\\uFEFFid;name\\r\\n1;' + name, 'utf16le');
    export const text = ({ name }) => 'Dear ' + name + ',\\nwelcome';
    export const swapped = ({ given, family }) => given + ' ' + family;
    export const bytes = ({ name }) => Buffer.from(name, 'latin1');
  `);
  assert.deepEqual(found, {
    address: 'whole', badge: 'hex-shift', badgeAsText: 'hex-shift', brokenMail: 'low-byte', bytes: 'low-byte', careless: 'link-letters',
    list: 'whole', mail: 'whole', mailBytes: 'whole', mailHeader: 'whole', page: 'whole', path: 'whole', slug: 'whole',
    swapped: 'order', text: 'whole',
  });
});

test('an apostrophe that is escaped in a page is right, and one in plain text is damage', async () => {
  assert.deepEqual(await each("Siobhán O'Connor", `
    const escaped = ({ name }) => name.replace("'", '&#39;');
    export const page = (person) => '<p>Dear ' + escaped(person) + '</p>';
    export const badge = (person) => '<?xml version="1.0"?><svg><text>' + escaped(person) + '</text></svg>';
    export const text = (person) => escaped(person);
  `), { page: 'whole', badge: 'whole', text: 'html-entities' });
});

test('an address next to the name is not taken for the name', async () => {
  assert.deepEqual(await each('Komáromi György', `
    export const mailbox = ({ name }) => name + ' <gyorgy.komaromi@example.test>';
    export const note = ({ name }) => 'Hi ' + name + ', your page is https://example.test/m/gy-rgy';
    export const broken = ({ name }) => Buffer.from(name).toString('latin1') + ' <gyorgy.komaromi@example.test>';
  `), { mailbox: 'whole', note: 'whole', broken: 'utf8-as-1252' });
});

test('a function that throws, or returns something else, is a stop that could not be read', async () => {
  const { code, out } = await attempt(`
    export const fine = (person) => person.name;
    export const fails = () => { throw new TypeError('no font for this name'); };
    export const rejects = async () => { throw new Error('the queue is closed'); };
    export const nothing = () => {};
    export const number = () => 7;
  `, '--names', 'Ana Pop');
  assert.equal(code, 2);
  assert.match(out, /\n {2}fails +could not be read: no font for this name\n/);
  assert.match(out, /\n {2}rejects +could not be read: the queue is closed\n/);
  assert.match(out, /\n {2}nothing +could not be read: it returned undefined, not a string or a Buffer\n/);
  assert.match(out, /\n {2}number +could not be read: it returned a number, not a string or a Buffer(\n|$)/);
  assert.doesNotMatch(out, /\n {2}fine/);
});

test('a default export is called by its own name', async () => {
  assert.deepEqual(await each('Ana Pop', 'export default function badge(person) { return person.name; }'), { badge: 'whole' });
});

test('--html writes the report', async () => {
  const report = join(temp, 'report.html');
  const { code } = await attempt("export const slug = ({ name }) => name.toLowerCase().replace(/[^a-z]/g, '-');", '--names', 'György', '--html', report);
  assert.equal(code, 1);
  assert.match(readFileSync(report, 'utf8'), /<h1>0 of 1 name came out whole<\/h1>[\s\S]*>slug<\/th>[\s\S]*Letters lost in a link: ö/);
});

test('wrong usage exits 2', async () => {
  const empty = await attempt('export const maximum = 40;');
  assert.equal(empty.code, 2);
  assert.match(empty.err, /names-\d+\.js exports no function/);
  for (const [args, said] of [[['try'], /try takes one file/], [['try', 'a.js', 'b.js'], /try takes one file/], [['try', 'nowhere.js'], /could not load nowhere\.js/]] as const) {
    const { code, err } = await tool(...args);
    assert.equal(code, 2, args.join(' '));
    assert.match(err, said);
    assert.match(err, /gy-rgy try <file>/);
  }
});
