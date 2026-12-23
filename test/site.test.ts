import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { build } from '../site/build.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('the page', () => {
  let temp: string;
  let url: string;
  let browser: Browser;
  let tab: Page;
  const requests: string[] = [];
  const errors: string[] = [];

  before(async () => {
    mkdirSync(join(root, '.tmp'), { recursive: true });
    temp = mkdtempSync(join(root, '.tmp', 'site-'));
    url = pathToFileURL(await build(temp)).href;
    browser = await chromium.launch();
    tab = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    tab.on('request', (request) => requests.push(request.url()));
    tab.on('pageerror', (error) => errors.push(error.message));
    tab.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await tab.goto(url);
  });
  after(async () => {
    await browser.close();
    rmSync(temp, { recursive: true, force: true });
  });

  const name = () => tab.getByLabel('The name');
  const came = () => tab.getByLabel('What came out');
  const verdict = () => tab.getByRole('status');
  const answered = (text: string) => tab.locator('[role=status]', { hasText: text }).waitFor({ timeout: 5000 });

  test('it is one file', () => {
    assert.deepEqual(readdirSync(temp), ['index.html']);
    const text = readFileSync(join(temp, 'index.html'), 'utf8');
    assert.doesNotMatch(text, /<link|<img|<script[^>]+src=|@import/i);
  });

  test('asks one question, with two fields', async () => {
    assert.equal(await tab.locator('h1').innerText(), 'What happened to this name?');
    assert.equal(await name().count(), 1);
    assert.equal(await came().count(), 1);
    assert.equal(await verdict().innerText(), '');
  });

  const examples: [string, string, string][] = [
    ['GyĂ¶rgy', 'UTF-8 read as Windows-1250', 'ö came out as Ă¶'],
    ['ErdQs', 'Only the low byte was kept', 'ő came out as Q'],
    ['ªtefan Þurcanu', 'Turkish letters in a Romanian name, then Central European bytes read as Western ones', 'Ș came out as ª'],
    ['Nguy?n', 'Letters the target does not have', 'ễ came out as ?'],
  ];
  for (const [seen, fault, spoken] of examples) {
    test(`trying ${seen} from the sentences above the fields`, async () => {
      await tab.getByRole('button', { name: seen }).click();
      await answered(fault);
      assert.equal(await came().inputValue(), seen);
      assert.equal(await verdict().innerText(), fault);
      assert.ok((await tab.locator('#letters .sr').allTextContents()).join().includes(spoken));
      assert.match(await tab.locator('#reasons').innerText(), /Fix: /);
      const values = new URLSearchParams(new URL(tab.url()).hash.slice(1));
      assert.equal(values.get('seen'), seen);
      assert.equal(values.get('right'), await name().inputValue());
    });
  }

  test('answers while typing', async () => {
    await name().fill('György');
    await came().fill('');
    await came().pressSequentially('Gy%C3%B6rgy', { delay: 10 });
    // On a slow machine a half-typed name gets its own answer first, so this waits for the last one.
    await tab.locator('#letters .one', { hasText: /^Gy%C3%B6rgy$/ }).waitFor({ timeout: 5000 });
    assert.equal(await verdict().innerText(), 'Link codes shown as text');
  });

  test('says when nothing explains it, and when nothing happened', async () => {
    await came().fill('Tamás');
    await answered('No known damage gives this. It may be a typing mistake.');
    assert.equal(await tab.locator('#reasons').innerText(), '');
    await came().fill('György ');
    await answered('Nothing happened. The name came out whole.');
    await came().fill('');
    await tab.waitForFunction(() => !document.querySelector('[role=status]')!.textContent);
    assert.equal(await tab.locator('#letters').innerText(), '');
  });

  test('takes a control picture copied from a report as the character it stands for', async () => {
    await name().fill('Ștefan');
    await came().fill('\u2418tefan');
    await answered('Only the low byte was kept');
  });

  test('opens with both names from the address', async () => {
    await tab.goto(`${url}#right=Erd%C5%91s&seen=Erd%3Fs`);
    await answered('Letters the target does not have');
    assert.equal(await name().inputValue(), 'Erdős');
  });

  test('works by keyboard', async () => {
    await tab.getByRole('button', { name: 'ErdQs' }).focus();
    await tab.keyboard.press('Enter');
    await answered('Only the low byte was kept');
  });

  test('says that nothing leaves the browser, and nothing does', async () => {
    assert.match(await tab.locator('main').innerText(), /Nothing you type leaves your browser\./);
    assert.deepEqual(requests.filter((r) => !r.startsWith('file:')), []);
    assert.deepEqual(errors, []);
  });

  test('has no sideways scroll on a phone, even with a very long name', async () => {
    await tab.setViewportSize({ width: 390, height: 844 });
    for (const [right, seen] of [['Wolfeschlegelsteinhausenbergerdorff Hubert', 'WOLFESCHLEGELSTEINHAUSENBERGERDORFF HUBERT'],
      ['Nguyễn Thị Ánh', '=?UTF-8?Q?Nguy=E1=BB=85n_Th=E1=BB=8B_=C3=81nh?=']]) {
      await name().fill(right);
      await came().fill(seen);
      await tab.waitForFunction(() => document.querySelector('[role=status]')!.textContent);
      await tab.waitForTimeout(300);
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth), 390, right);
    }
  });
});
