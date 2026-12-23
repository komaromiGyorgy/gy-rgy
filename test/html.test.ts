import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { byId, damages } from '../src/damage.ts';
import { people, person, type Person } from '../src/people.ts';
import { html } from '../src/report/html.ts';
import { columnWidth, letter, width } from '../src/report/row.ts';
import { judge, type Result } from '../src/run.ts';

const bad = (name: string, id: string) => byId(id).apply(name)[0] ?? name;

/** Six stops for one person, with the kinds of damage the report has to draw. */
function tried(who: Person): Result {
  const name = who.name;
  const stop = (title: string, text: string, notes?: string[]) => ({ title, ...judge(name, { text, notes }) });
  return {
    person: who,
    stops: [
      stop('Sign-up form', name, ['A note about this stop.']),
      stop('Member API', bad(bad(name, 'utf8-as-1252'), 'utf8-as-1252')),
      stop('Profile link', bad(name, 'url-codes')),
      stop('Welcome e-mail', bad(name, 'mail-word')),
      stop('Member list (CSV)', bad(name, 'letters-dropped')),
      stop('Badge (PDF)', bad(name, 'hex-shift')),
      { title: 'Old system', seen: null, whole: false, steps: [], notes: ['not found'] },
      { title: 'Partner feed', seen: null, whole: false, steps: [], notes: [], error: 'HTTP 500 from /a-rather-long-path/without-any-break-in-it-at-all' },
    ],
  };
}

const long = person('Wolfeschlegelsteinhausenbergerdorff Hubert Blaine', 'Wolfeschlegelsteinhausenbergerdorff',
  'Hubert Blaine', 'Asked for', 'A very long name.', 13);
const results = [...people, long].map(tried);
const report = html(results);

test('the first line says how many names came out whole', () => {
  assert.match(report, /<h1>0 of 13 names came out whole<\/h1>/);
  const fine = { person: people[0], stops: [{ title: 'API', seen: people[0].name, whole: true, steps: [], notes: [] }] };
  assert.match(html([fine]), /<h1>1 of 1 name came out whole<\/h1>/);
});

test('the report is one file that loads nothing', () => {
  assert.match(report, /^<!doctype html>/);
  assert.doesNotMatch(report, /<script|<link|<img|\ssrc=|url\(|@import|https?:\/\//i);
});

test('text from a stop is escaped, and control characters are pictured', () => {
  const hostile = html([{
    person: people[0],
    stops: [{ title: '<b>API</b>', ...judge(people[0].name, { text: '<img src=x>\x1b[2J', notes: ['<i>note</i>'] }) }],
  }]);
  assert.doesNotMatch(hostile, /<img|<i>|<b>|\x1b/);
  assert.match(hostile, /&lt;b&gt;API/);
});

describe('in a browser', () => {
  let browser: Browser;
  let tab: Page;
  const requests: string[] = [];
  before(async () => {
    browser = await chromium.launch();
    tab = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    tab.on('request', (request) => requests.push(request.url()));
    await tab.setContent(report);
  });
  after(() => browser.close());

  test('it makes no network requests', () => {
    assert.deepEqual(requests, []);
  });

  test('every broken cell says in words what happened to the letter', async () => {
    const texts = await tab.locator('td.x').evaluateAll((cells) => cells.map((c) => c.querySelector('.sr')?.textContent ?? ''));
    assert.ok(texts.length > 50);
    for (const text of texts) assert.match(text, /^.+ (came out as|is missing)/);
    const mojibake = await tab.locator('section').first().locator('tr').filter({ hasText: 'Member API' }).locator('.sr').allTextContents();
    assert.ok(mojibake.includes('á came out as ÃƒÂ¡'), mojibake.join('; '));
    assert.ok(mojibake.includes('ö came out as ÃƒÂ¶'), mojibake.join('; '));
  });

  test('a screen reader gets tables with the stop as the row heading', async () => {
    assert.equal(await tab.getByRole('table').count(), 13);
    const first = tab.getByRole('table', { name: 'Komáromi György' });
    assert.equal(await first.getByRole('row').count(), 8);
    assert.equal(await first.getByRole('rowheader', { name: 'Sign-up form' }).count(), 1);
    assert.match((await first.getByRole('row').first().textContent())!, /Came out whole\./);
  });

  test('names are not to be translated', async () => {
    assert.equal(await tab.locator('h2:not([translate="no"])').count(), 0);
    assert.equal(await tab.locator('td.l:not([translate="no"]), td.one.text:not([translate="no"])').count(), 0);
    assert.ok((await tab.locator('td.l').count()) > 200);
  });

  test('a whole name is plain text, because gaps between its letters would look like damage', async () => {
    assert.equal(await tab.locator('tr.whole td.l').count(), 0);
    const first = tab.locator('section').first().locator('tr.whole td.one');
    assert.deepEqual([...new Set(await first.allTextContents())], ['Komáromi György']);
  });

  test('the letters of all broken names stand in the same columns', async () => {
    const lefts = await tab.locator('section').first().locator('tr.aligned').evaluateAll((rows) =>
      rows.map((row) => Array.from(row.querySelectorAll('td.l'), (cell) => Math.round(cell.getBoundingClientRect().left)).join()));
    assert.equal(lefts.length, 2);
    assert.equal(new Set(lefts).size, 1);
  });

  test('PDF text pushed out of step is one string, because its letters stand for no letter of the name', async () => {
    const badge = (name: string) => tab.locator('section').filter({ has: tab.getByRole('heading', { name }) })
      .locator('tr').filter({ hasText: 'Badge (PDF)' });
    assert.equal(await badge('Erdős Győző').locator('td.one').count(), 1);
    assert.equal(await badge('Erdős Győző').locator('td.x').count(), 0);
  });

  test('opening the explanation leaves the letters and the link where they are', async () => {
    const row = tab.locator('tr').filter({ hasText: 'Member API' }).first();
    const places = () => row.evaluate((el) => ['td.l', 'th', 'summary'].map((s) =>
      Math.round(el.querySelector(s)!.getBoundingClientRect().top - el.getBoundingClientRect().top)));
    const closed = await places();
    await row.locator('summary').click();
    assert.equal(await row.locator('details[open]').count(), 1);
    assert.deepEqual(await places(), closed);
    await row.locator('summary').click();
  });

  test('a name written right to left is one piece, so its letters keep their order', () => {
    const seen = bad('محمد علي', 'utf8-as-1252');
    const arabic = html([{ person: person('محمد علي', 'علي', 'محمد', 'Asked for', 'x.', 13), stops: [
      { title: 'API', ...judge('محمد علي', { text: 'محمد علي' }) }, { title: 'Mail', ...judge('محمد علي', { text: seen }) }] }]);
    assert.match(arabic, /<tr role="row" class="whole">.*<td role="cell" class="one text" translate="no">محمد علي<\/td>/);
    assert.match(arabic, /UTF-8 read as Windows-1252/);
    assert.doesNotMatch(arabic, /<td role="cell" class="l/);
    // What came out wrong has the right name above it, as a whole.
    assert.equal(arabic.match(/<span class="fix" aria-hidden="true">محمد علي<\/span><span class="wrong">/g)?.length, 1);
  });

  test('a space that only looks like one is shown by its number', () => {
    assert.match(letter({ right: ' ', seen: '\xa0' }), /<span class="got" aria-hidden="true">&lt;A0&gt;<\/span>.*The space came out as &lt;A0&gt;/);
  });

  test('a column is as wide as the number shown for an unseen letter', () => {
    assert.ok(columnWidth({ right: 'í', seen: 'Ã\xad' }) > width('Ã<AD>'));
  });

  test('whole rows are lighter than broken ones', async () => {
    const colour = (stop: string) => tab.locator('section').first().locator('tr').filter({ hasText: stop })
      .locator('td.l, td.one').first().evaluate((cell) => getComputedStyle(cell).color);
    assert.equal(await colour('Sign-up form'), 'rgb(107, 107, 107)');
    assert.equal(await colour('Member API'), 'rgb(17, 17, 17)');
  });

  test('the cause and the fix open from the keyboard', async () => {
    const summary = tab.locator('summary').first();
    await summary.focus();
    await tab.keyboard.press('Enter');
    assert.match(await tab.locator('details[open]').first().innerText(), /Fix: /);
  });

  for (const width of [390, 1280]) {
    test(`nothing reaches past the page at ${width} px, with everything open`, async () => {
      await tab.setViewportSize({ width, height: 900 });
      await tab.locator('details').evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));
      const overflow = await tab.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        past: Array.from(document.querySelectorAll('main *:not(.sr):not(.sr *):not(.ruler *)'))
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 0.5)
          .map((el) => el.outerHTML.slice(0, 80)).slice(0, 5),
      }));
      assert.deepEqual(overflow, { page: width, past: [] });
    });
  }
});

test('gy-rgy run --html writes the report', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  mkdirSync(join(root, '.tmp'), { recursive: true });
  const temp = mkdtempSync(join(root, '.tmp', 'html-'));
  const server = createServer((_, response) => response.end('{"name":"GyÃ¶rgy"}'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const config = join(temp, 'config.js');
    writeFileSync(config, `import { json } from '../../src/index.ts';
export default { url: 'http://127.0.0.1:${(server.address() as AddressInfo).port}', names: ['György'], stops: [json('API', { path: () => '/' })] };\n`);
    const out = join(temp, 'report.html');
    const code = await new Promise((resolve) => {
      execFile(process.execPath, ['src/cli.ts', 'run', relative(root, config), '--html', out], { cwd: root },
        (error) => resolve(error?.code ?? 0));
    });
    assert.equal(code, 1);
    assert.match(readFileSync(out, 'utf8'), /^<!doctype html>[\s\S]*ö came out as Ã¶/);
  } finally {
    server.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('the catalogue is what the report explains from', () => {
  for (const damage of damages) assert.ok(damage.what, damage.id);
});
