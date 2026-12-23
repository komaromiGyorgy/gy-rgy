import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { start } from '../demo/server.ts';
import { csv, form, json, mail, page, pdf, run, type Result } from '../src/index.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
mkdirSync(join(root, '.tmp'), { recursive: true });
const temp = mkdtempSync(join(root, '.tmp', 'run-'));
after(() => rmSync(temp, { recursive: true, force: true }));

function node(args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, args, { cwd: root, env: { ...process.env, ...env } }, (error, out, err) => {
      resolve({ code: error ? Number(error.code) : 0, out, err });
    });
  });
}

/** What one person's name looked like at one stop. */
function at(results: Result[], name: string, title: string) {
  const stop = results.find((r) => r.person.name === name)?.stops.find((s) => s.title === title);
  assert.ok(stop, `no stop ${title} for ${name}`);
  return { seen: stop.seen, steps: stop.steps.map((s) => s.id), notes: stop.notes, error: stop.error };
}

describe('the demo, with a real browser', () => {
  let demo: Awaited<ReturnType<typeof start>>;
  let results: Result[];
  before(async () => {
    const folder = relative(process.cwd(), join(temp, 'mail'));
    demo = await start(folder);
    process.env.DEMO_URL = demo.url;
    process.env.DEMO_MAIL = folder;
    const config = (await import('../demo/gy-rgy.config.js')).default;
    results = await run(config);
  });
  after(() => demo.close());

  const titles = ['Sign-up form', 'Member API', 'Profile link', 'Welcome e-mail', 'Member list (CSV)', 'Badge (PDF)'];

  test('twelve people go through six stops without a stop failing', () => {
    assert.equal(results.length, 12);
    for (const result of results) {
      assert.deepEqual(result.stops.map((s) => s.title), titles);
      for (const stop of result.stops) assert.equal(stop.error, undefined, `${result.person.name}: ${stop.title}`);
    }
  });

  test('every broken name at every stop has a reason', () => {
    for (const result of results) {
      for (const stop of result.stops) {
        const where = `${result.person.name} at ${stop.title}: ${JSON.stringify(stop.seen)}`;
        assert.ok(stop.seen !== null, where);
        assert.ok(stop.whole || stop.steps.length > 0, where);
      }
    }
  });

  const expected: [string, string, string[], string][] = [
    ['Komáromi György', 'Sign-up form', [], 'Komáromi György'],
    ['Komáromi György', 'Member API', [], 'Komáromi György'],
    ['Komáromi György', 'Profile link', ['link-letters'], 'kom-romi-gy-rgy'],
    ['Komáromi György', 'Welcome e-mail', [], 'Komáromi György'],
    ['Komáromi György', 'Member list (CSV)', [], 'Komáromi György'],
    ['Komáromi György', 'Badge (PDF)', [], 'Komáromi György'],
    ['Erdős Győző', 'Sign-up form', [], 'Erdős Győző'],
    ['Erdős Győző', 'Member API', [], 'Erdős Győző'],
    ['Erdős Győző', 'Profile link', ['link-letters'], 'erd-s-gy-z-'],
    ['Erdős Győző', 'Welcome e-mail', ['low-byte'], 'ErdQs GyQzQ'],
    ['Erdős Győző', 'Member list (CSV)', [], 'Erdős Győző'],
    ['Erdős Győző', 'Badge (PDF)', ['hex-shift'], 'Erd 2 w‘Qz'],
    ['Ștefan Țurcanu', 'Sign-up form', [], 'Ștefan Țurcanu'],
    ['Ștefan Țurcanu', 'Member API', [], 'Ștefan Țurcanu'],
    ['Ștefan Țurcanu', 'Profile link', ['link-letters'], '-tefan-urcanu'],
    ['Annelies van der Berg', 'Profile link', [], 'annelies-van-der-berg'],
    ['Ștefan Țurcanu', 'Welcome e-mail', ['low-byte'], '\x18tefan \x1Aurcanu'],
    ['Ștefan Țurcanu', 'Member list (CSV)', [], 'Ștefan Țurcanu'],
    ['Ștefan Țurcanu', 'Badge (PDF)', ['hex-shift'], '!‡FV`an !§W&6 àu'],
    ["Siobhán O'Connor", 'Welcome e-mail', [], "Siobhán O'Connor"],
  ];
  for (const [name, title, steps, seen] of expected) {
    test(`${name} at ${title}: ${steps.join(', ') || 'whole'}`, () => {
      const got = at(results, name, title);
      assert.deepEqual([got.steps, got.seen], [steps, seen]);
    });
  }

  test('the CSV is right, and the note says what Excel would do with it', () => {
    assert.deepEqual(at(results, 'Komáromi György', 'Member list (CSV)').notes, [
      'Excel on a Hungarian Windows opens this as KomĂˇromi GyĂ¶rgy, because the file has no byte order mark.',
    ]);
  });
});

test('npm run demo starts the app, prints the result and stops', async () => {
  const before = readdirSync(join(root, '.tmp')).filter((f) => f.startsWith('demo-'));
  const { code, out, err } = await node(['demo/run.ts']);
  assert.equal(code, 0, err);
  assert.match(out, /^1 of 12 names came out whole\.\n/);
  assert.match(out, /Welcome e-mail +ErdQs GyQzQ +Only the low byte was kept/);
  assert.match(out, /Badge \(PDF\) +Erd 2 w‘Qz +A letter too big for a built-in PDF font/);
  assert.match(out, /␘tefan ␚urcanu/);
  assert.doesNotMatch(out, /[\x00-\x08\x0b-\x1f]/);
  assert.deepEqual(readdirSync(join(root, '.tmp')).filter((f) => f.startsWith('demo-')), before);
});

describe('single stops', () => {
  let server: Server;
  let url: string;
  const routes: Record<string, () => [number, string, string | Buffer]> = {};

  before(async () => {
    server = createServer((request, response) => {
      const route = routes[new URL(request.url!, 'http://x').pathname];
      const [status, type, body] = route ? route() : [404, 'text/plain', 'no'];
      response.writeHead(status, { 'content-type': type });
      response.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  const reply = (path: string, type: string, body: string | Buffer, status = 200) => {
    routes[path] = () => [status, type, body];
  };

  async function read(name: string, stop: Parameters<typeof run>[0]['stops'][number]) {
    const [result] = await run({ url, stops: [stop], names: [name] });
    const [only] = result.stops;
    return { seen: only.seen, steps: only.steps.map((s) => s.id), notes: only.notes, error: only.error };
  }

  async function drawn(draw: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
    const doc = new PDFDocument({ size: [400, 200] });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    const done = new Promise((resolve) => doc.on('end', resolve));
    draw(doc);
    doc.end();
    await done;
    return Buffer.concat(chunks);
  }

  test('a stop that returns 500 or is down gives an error, and the others still run', async () => {
    reply('/broken', 'text/plain', 'boom', 500);
    reply('/ok', 'application/json', JSON.stringify({ name: 'György' }));
    const [result] = await run({
      url,
      names: ['György'],
      stops: [
        json('Broken', { path: () => '/broken' }),
        page('Down', { path: () => 'http://127.0.0.1:1/' }),
        json('Fine', { path: () => '/ok' }),
      ],
    });
    assert.match(result.stops[0].error!, /^HTTP 500 from \/broken$/);
    assert.match(result.stops[1].error!, /could not reach http:\/\/127\.0\.0\.1:1\//);
    assert.equal(result.stops[2].error, undefined);
    assert.equal(result.stops[2].seen, 'György');
  });

  test('a form that answers 500 is an error with the status', async () => {
    reply('/form', 'text/html; charset=utf-8', '<form method="post" action="/boom"><input id="n" name="n"><button>Go</button></form>');
    reply('/boom', 'text/plain', 'boom', 500);
    const got = await read('György', form('Form', { path: '/form', fill: { '#n': (p) => p.name }, submit: 'button' }));
    assert.match(got.error!, /HTTP 500 from \/boom/);
  });

  test('a form page that is not there is an error with the status', async () => {
    const got = await read('György', form('Form', { path: '/gone', fill: { '#n': (p) => p.name }, submit: 'button' }));
    assert.match(got.error!, /^HTTP 404 from \/gone$/);
  });

  test('a form sent by script is read once the answer is on the page', async () => {
    reply('/script', 'text/html; charset=utf-8', `<input id="n"><button>Go</button><p id="out"></p><script>
      document.querySelector('button').onclick = async () => {
        const answer = await fetch('/echo', { method: 'POST' });
        document.querySelector('#out').textContent = (await answer.text()) + document.querySelector('#n').value.toUpperCase();
      };</script>`);
    reply('/echo', 'text/plain', '');
    const got = await read('György', form('Form', {
      path: '/script', fill: { '#n': (p) => p.name }, submit: 'button', read: '#out:not(:empty)',
    }));
    assert.deepEqual([got.seen, got.steps], ['GYÖRGY', ['capitals']]);
  });

  test('page reads what a browser would show, so double escaping is seen', async () => {
    reply('/twice', 'text/html; charset=utf-8', '<!doctype html><head><title>no</title></head><div class="a"><span id="who">Gy&amp;ouml;rgy</span></div>');
    reply('/once', 'text/html; charset=utf-8', '<p>Hello <b class="who big">Gy&ouml;rgy O&#39;Connor</b></p>');
    assert.deepEqual((await read('György', page('P', { path: () => '/twice', pick: '#who' }))).steps, ['html-entities']);
    assert.equal((await read("György O'Connor", page('P', { path: () => '/once', pick: 'b.who' }))).seen, "György O'Connor");
    assert.equal((await read("György O'Connor", page('P', { path: () => '/once' }))).seen, "György O'Connor");
    assert.match((await read('György', page('P', { path: () => '/once', pick: '#none' }))).error!, /nothing matches #none/);
    assert.match((await read('György', page('P', { path: () => '/once', pick: 'p > b' }))).error!, /tag, #id and \.class/);
  });

  test('a page without the name says not found', async () => {
    reply('/other', 'text/html', '<p>Nothing to see here</p><p>12 members</p>');
    const got = await read('Komáromi György', page('P', { path: () => '/other' }));
    assert.deepEqual([got.seen, got.steps, got.notes], [null, [], ['not found']]);
  });

  test('a part that nothing explains is shown as it is', async () => {
    reply('/odd', 'application/json', '{"name":"Tamás"}');
    const got = await read('György', json('J', { path: () => '/odd' }));
    assert.deepEqual([got.seen, got.steps], ['Tamás', []]);
  });

  test('a mail header that was encoded twice', async () => {
    const once = `=?UTF-8?B?${Buffer.from('György').toString('base64')}?=`;
    const twice = `=?UTF-8?B?${Buffer.from(once).toString('base64')}?=`;
    const file = join(temp, 'twice.eml');
    writeFileSync(file, `To: ${once} <a@example.test>\r\nSubject: ${twice}\r\n\r\nhi\r\n`);
    assert.deepEqual((await read('György', mail('M', { file: () => file, part: 'subject' }))).steps, ['mail-word']);
    assert.equal((await read('György', mail('M', { file: () => file, part: 'to' }))).seen, 'György');
    assert.match((await read('György', mail('M', { file: () => join(temp, 'no.eml') }))).error!, /no\.eml/);
  });

  test('a mail in Windows-1252 keeps its own signs on every Node version', async () => {
    const file = join(temp, 'western.eml');
    const head = 'Content-Type: text/plain; charset=windows-1252\r\nContent-Transfer-Encoding: 8bit\r\n\r\n';
    // 0x8A is Š and 0x9E is ž, in the range that Node 22.18 reads as control characters
    writeFileSync(file, Buffer.concat([Buffer.from(head), Buffer.from([0x8a, 0x61, 0x9e, 0x61])]));
    assert.equal((await read('Šaža', mail('M', { file: () => file }))).seen, 'Šaža');
  });

  test('a page is read in the character set it says it is in', async () => {
    const latin = (text: string) => Buffer.from(text, 'latin1');
    reply('/header', 'text/html; charset=iso-8859-1', latin('<p id="n">György</p>'));
    reply('/meta', 'text/html', latin('<meta charset="windows-1250"><p id="n">György</p>'));
    reply('/equiv', 'text/html', latin('<meta http-equiv="content-type" content="text/html; charset=windows-1252"><p id="n">György</p>'));
    reply('/silent', 'text/html', latin('<p id="n">György</p>'));
    for (const path of ['/header', '/meta', '/equiv']) {
      assert.equal((await read('György', page('P', { path: () => path, pick: '#n' }))).seen, 'György', path);
    }
    assert.deepEqual((await read('György', page('P', { path: () => '/silent', pick: '#n' }))).steps, ['not-utf8']);
  });

  test('a CSV with a byte order mark has no note, and can come from a file', async () => {
    const file = join(temp, 'list.csv');
    writeFileSync(file, '\uFEFFemail;full name\r\nperson-13@example.test;"György; the first"\r\n');
    const got = await read('György; the first', csv('C', { file }));
    assert.deepEqual([got.seen, got.notes], ['György; the first', []]);
  });

  test('the note for a CSV without a byte order mark', async () => {
    reply('/list.csv', 'text/csv', 'email,name\r\nperson-13@example.test,György\r\n');
    const got = await read('György', csv('C', { path: '/list.csv' }));
    assert.deepEqual([got.seen, got.notes], ['György', [
      'Excel on a Hungarian Windows opens this as GyĂ¶rgy, because the file has no byte order mark.',
    ]]);
  });

  test('a CSV in UTF-16 is read by its byte order mark, and has no note', async () => {
    const list = '\uFEFF"id"\t"name"\t"email"\r\n"1"\t"Erdős Győző"\t"person-01@example.test"\r\n';
    const little = Buffer.from(list, 'utf16le');
    for (const bytes of [little, Buffer.from(little).swap16()]) {
      reply('/wide.csv', 'text/csv; charset=utf-16', bytes);
      const got = await read('Erdős Győző', csv('C', { path: '/wide.csv' }));
      assert.deepEqual([got.seen, got.steps, got.notes], ['Erdős Győző', [], []], bytes.subarray(0, 2).toString('hex'));
    }
    // damage in it is still seen
    reply('/wide.csv', 'text/csv', Buffer.from(list.replace('Erdős Győző', 'Erd?s Gy?z?'), 'utf16le'));
    assert.deepEqual((await read('Erdős Győző', csv('C', { path: '/wide.csv' }))).steps, ['question-marks']);
  });

  test('CSV columns for given and family names are put together', async () => {
    reply('/two.csv', 'text/csv', '\uFEFFemail,given name,family name\nperson-13@example.test,Ana,Pop\n');
    assert.equal((await read('Ana Pop', csv('C', { path: '/two.csv' }))).seen, 'Ana Pop');
  });

  test('a mail is broken when only one of its parts is', async () => {
    const file = join(temp, 'parts.eml');
    const part = (type: string, text: string) =>
      `--i\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(text).toString('base64')}\r\n`;
    const write = (text: string, html: string) => writeFileSync(file, 'Content-Type: multipart/mixed; boundary=o\r\n\r\n' +
      '--o\r\nContent-Type: multipart/alternative; boundary=i\r\n\r\n' + part('text/plain', text) + part('text/html', html) +
      '--i--\r\n--o\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n\r\nAAAA\r\n--o--\r\n');
    const steps = async () => (await read('Komáromi György', mail('M', { file: () => file }))).steps;
    write('Dear Komáromi György,', '<p>Dear <b>Komáromi György</b></p>');
    assert.deepEqual(await steps(), []);
    write('Dear Komáromi György,', '<p>Dear <b>KomÃ¡romi GyÃ¶rgy</b></p>');
    assert.deepEqual(await steps(), ['utf8-as-1252']);
    write('Dear KomÃ¡romi GyÃ¶rgy,', '<p>Dear <b>Komáromi György</b></p>');
    assert.deepEqual(await steps(), ['utf8-as-1252']);
  });

  test('a subject without the name is not shown as the name', async () => {
    const file = join(temp, 'subject.eml');
    writeFileSync(file, 'Subject: Welcome to the club\r\n\r\nhi\r\n');
    const got = await read('Komáromi György', mail('M', { file: () => file, part: 'subject' }));
    assert.deepEqual([got.seen, got.notes], [null, ['not found']]);
  });

  test('a name that goes on in the next line is whole', async () => {
    const file = join(temp, 'wrapped.eml');
    writeFileSync(file, 'Content-Type: text/plain; charset=utf-8\r\n\r\nDear María José\r\nNúñez, welcome\r\n');
    assert.equal((await read('María José Núñez', mail('M', { file: () => file }))).seen, 'María José Núñez');
    reply('/wrapped.pdf', 'application/pdf', await drawn((doc) => doc.fontSize(40).text('Komáromi György', 20, 20, { width: 200 })));
    assert.equal((await read('Komáromi György', pdf('B', { path: () => '/wrapped.pdf' }))).seen, 'Komáromi György');
  });

  test('an address in a mail, on a page or in a PDF is not taken for the name', async () => {
    const address = 'http://localhost:3000/members/1/kom-romi-gy-rgy';
    const file = join(temp, 'profile.eml');
    writeFileSync(file, `Content-Type: text/plain; charset=utf-8\r\n\r\nDear Komáromi György,\r\n\r\nYour public profile: ${address}\r\n`);
    reply('/profile', 'text/html; charset=utf-8', `<title>Komáromi György</title><h1>KOMÁROMI GYÖRGY</h1><p>Share: <a href="${address}">kom-romi-gy-rgy</a></p>`);
    reply('/profile.pdf', 'application/pdf', await drawn((doc) => doc.fontSize(20).text('Komáromi György', 20, 20).fontSize(9).text(address, 20, 60)));
    for (const stop of [mail('M', { file: () => file }), page('P', { path: () => '/profile' }), pdf('B', { path: () => '/profile.pdf' })]) {
      const got = await read('Komáromi György', stop);
      assert.deepEqual([got.seen, got.steps], ['Komáromi György', []], stop.title);
    }
  });

  test('two cells next to each other are not a changed name order', async () => {
    reply('/cells', 'text/html; charset=utf-8', '<table><tr><td>György</td><td>Komáromi</td></tr></table>');
    assert.equal((await read('Komáromi György', page('P', { path: () => '/cells' }))).seen, null);
  });

  test('a no-break space on a page looks like a space, so the name is whole', async () => {
    reply('/nbsp', 'text/html; charset=utf-8', '<p>Dear <b id="n">Komáromi&nbsp;György</b>, hello</p>');
    for (const pick of [undefined, '#n']) {
      const got = await read('Komáromi György', page('P', { path: () => '/nbsp', pick }));
      assert.deepEqual([got.seen, got.steps], ['Komáromi György', []]);
    }
  });

  test('a no-break space or a line break inside a stored name is not a space', async () => {
    reply('/hard', 'application/json', JSON.stringify({ name: 'Komáromi\xa0György' }));
    const got = await read('Komáromi György', json('J', { path: () => '/hard' }));
    assert.deepEqual([got.seen, got.steps], ['Komáromi\xa0György', []]);
    reply('/hard', 'application/json', JSON.stringify({ name: 'Komáromi\nGyörgy' }));
    assert.equal((await read('Komáromi György', json('J', { path: () => '/hard' }))).seen, null);
  });

  test('a curly apostrophe is shown as it is and is not called a cut', async () => {
    reply('/curly', 'text/html; charset=utf-8', '<p id="n">Siobhán O&rsquo;Connor</p>');
    const picked = await read("Siobhán O'Connor", page('P', { path: () => '/curly', pick: '#n' }));
    assert.deepEqual([picked.seen, picked.steps], ['Siobhán O’Connor', []]);
    assert.deepEqual((await read("Siobhán O'Connor", page('P', { path: () => '/curly' }))).notes, ['not found']);
  });

  test('a CSV with semicolons, quotes and line breaks inside its fields', async () => {
    const row = 'person-01@example.test';
    const lists = [
      `id;name;note;email\r\n1;"Komáromi György";"a;b ""q""\r\nline two, x";${row}\r\n`,
      `"name";"note, or not, or, maybe";"email"\r\nKomáromi György;a,b,c;${row}\r\n`,
      `"id\nnumber",name,email\r\n1,Komáromi György,${row}\r\n`,
      `sorszám;név;cím\r\n1;Komáromi György;${row}\r\n`,
      `family name;given name;email\r\nKomáromi;György;${row}\r\n`,
    ];
    for (const list of lists) {
      reply('/hard.csv', 'text/csv', list);
      const got = await read('Komáromi György', csv('C', { path: '/hard.csv' }));
      assert.equal(got.seen, 'Komáromi György', list);
      assert.deepEqual(got.notes, ['Excel on a Hungarian Windows opens this as KomĂˇromi GyĂ¶rgy, because the file has no byte order mark.'], list);
    }
  });

  test('PDF letters that are each placed on their own', async () => {
    reply('/letters.pdf', 'application/pdf', await drawn((doc) => {
      doc.font('Helvetica').fontSize(24);
      let x = 20;
      for (const letter of 'Komáromi György') {
        doc.text(letter, x, 50, { lineBreak: false });
        x += doc.widthOfString(letter) + 1;
      }
    }));
    assert.equal((await read('Komáromi György', pdf('B', { path: () => '/letters.pdf' }))).seen, 'Komáromi György');
  });

  test('PDF text drawn in pieces and out of order is put back together', async () => {
    reply('/split.pdf', 'application/pdf', await drawn((doc) => {
      doc.font('Helvetica').fontSize(24);
      const at = (before: string) => 20 + doc.widthOfString(before);
      for (const [piece, before] of [['rgy', 'Gyö'], ['Gy', ''], ['ö', 'Gy']]) {
        doc.text(piece, at(before), 50, { lineBreak: false });
      }
    }));
    const got = await read('György', pdf('B', { path: () => '/split.pdf' }));
    assert.deepEqual([got.seen, got.steps], ['György', []]);
  });

  test('a PDF without the name says not found', async () => {
    reply('/blank.pdf', 'application/pdf', await drawn((doc) => doc.text('Member badge', 20, 20)));
    const got = await read('György', pdf('B', { path: () => '/blank.pdf' }));
    assert.deepEqual([got.seen, got.notes], [null, ['not found']]);
  });

  test('a stop can be written by hand, for example to send a header', async () => {
    reply('/me', 'application/json', '{"name":"GYÖRGY"}');
    const got = await read('György', {
      title: 'Behind a login',
      async read(person, { url }) {
        const answer = await fetch(new URL('/me', url), { headers: { authorization: `Bearer ${person.id}` } });
        return { text: (await answer.json() as { name: string }).name };
      },
    });
    assert.deepEqual([got.seen, got.steps], ['GYÖRGY', ['capitals']]);
  });

  test('gy-rgy run exits 0, 1 or 2 and can print JSON', async () => {
    reply('/who', 'application/json', '{"name":"György"}');
    reply('/caps', 'application/json', '{"name":"GYÖRGY"}');
    const config = (file: string, path: string) => {
      const at = join(temp, file);
      writeFileSync(at, `import { json } from '../../src/index.ts';
export default { url: ${JSON.stringify(url)}, names: ['György'], stops: [json('API', { path: () => '${path}' })] };\n`);
      return relative(root, at);
    };
    const whole = await node(['src/cli.ts', 'run', config('whole.js', '/who')]);
    assert.deepEqual([whole.code, whole.out.split('\n')[0]], [0, '1 of 1 name came out whole.']);
    const broken = await node(['src/cli.ts', 'run', config('broken.js', '/caps'), '--json']);
    assert.equal(broken.code, 1);
    assert.equal(JSON.parse(broken.out)[0].stops[0].seen, 'GYÖRGY');
    const down = await node(['src/cli.ts', 'run', config('down.js', '/missing')]);
    assert.equal(down.code, 2);
    assert.match(down.out, /could not be read: HTTP 404 from \/missing/);
    const named = await node(['src/cli.ts', 'run', config('named.js', '/who'), '--names', 'Anna, György']);
    assert.match(named.out, /^1 of 2 names came out whole\./);
    const nowhere = await node(['src/cli.ts', 'run', config('b.js', '/who'), '--html', join(temp, 'no', 'such.html')]);
    assert.equal(nowhere.code, 2);
    assert.match(nowhere.err, /ENOENT/);
    for (const args of [['run', 'nowhere.js'], ['run', '--bogus'], ['run', config('c.js', '/who'), '--names', ' , '], ['run', config('a.js', '/who'), 'extra']]) {
      assert.equal((await node(['src/cli.ts', ...args])).code, 2, args.join(' '));
    }
  });
});
