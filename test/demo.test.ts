// The demo is an app that a language model wrote. gy-rgy runs on it as on any other app.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { people } from '../src/people.ts';
import { faults, whole } from '../src/report/text.ts';
import type { Result } from '../src/run.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const apps = ['haiku-1', 'haiku-2', 'haiku-3', 'opus-1', 'opus-2', 'opus-3', 'sonnet-1', 'sonnet-2', 'sonnet-3'];
const stops = ['Sign-up form', 'Member API', 'Profile link', 'Welcome e-mail', 'Member list (CSV)', 'Badge (PDF)'];
const folder = new URL('../demo/apps/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, folder), 'utf8');

interface Other {
  name: string;
  seen?: string | null;
  fault: string;
}
interface Measured {
  people: number;
  apps: Record<string, { sha256: string; whole: number; stops: Record<string, { whole: number; others: Other[] }> }>;
}

interface Said {
  code: number;
  out: string;
  err: string;
  /** Folders that are still there. Another test file may run the demo at the same time, so only those of this run. */
  left: string[];
}
function demo(...args: string[]): Promise<Said> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, ['demo/run.ts', ...args], { cwd: root, maxBuffer: 1e8 }, (error, out, err) => {
      const left = existsSync(`${root}/.tmp`) ? readdirSync(`${root}/.tmp`).filter((f) => f.startsWith(`demo-${child.pid}-`)) : [];
      resolve({ code: error ? Number(error.code) : 0, out, err, left });
    });
  });
}

describe('the app Haiku wrote, with a real browser', () => {
  let results: Result[];
  let said: Said;
  before(async () => {
    said = await demo('--json');
    results = JSON.parse(said.out);
  });
  const at = (name: string, title: string) => {
    const stop = results.find((r) => r.person.name === name)!.stops.find((s) => s.title === title)!;
    return [stop.seen, stop.steps.map((s) => s.id).join()];
  };

  test('npm run demo takes twelve people through six stops, and leaves nothing behind', () => {
    assert.equal(said.code, 0, said.err);
    assert.deepEqual(results.map((r) => r.person.name), people.map((p) => p.name));
    for (const result of results) {
      assert.deepEqual(result.stops.map((s) => s.title), stops);
      for (const stop of result.stops) {
        assert.equal(stop.error, undefined, `${result.person.name}: ${stop.title}`);
        assert.ok(stop.whole || stop.steps.length, `${result.person.name}: ${stop.title} has no reason`);
      }
    }
    assert.deepEqual(said.left, []);
  });

  const expected: [string, string, string, string][] = [
    ['Komáromi György', 'Sign-up form', 'Komáromi György', ''],
    ['Komáromi György', 'Member API', 'Komáromi György', ''],
    ['Komáromi György', 'Profile link', 'komaromi-gyorgy', ''],
    // the mail holds the link as well, and that is no damage
    ['Komáromi György', 'Welcome e-mail', 'Komáromi György', ''],
    ['Komáromi György', 'Member list (CSV)', 'Komáromi György', ''],
    ['Komáromi György', 'Badge (PDF)', 'Komáromi György', ''],
    ['Erdős Győző', 'Badge (PDF)', 'Erd 2 w‘Qz', 'hex-shift'],
    ['Łukasz Wójcik', 'Profile link', 'lukasz-wojcik', ''],
    ['Łukasz Wójcik', 'Badge (PDF)', 'V¶ 7¢ Wójcik', 'hex-shift'],
    ["Siobhán O'Connor", 'Welcome e-mail', "Siobhán O'Connor", ''],
    ['İpek Yılmaz', 'Profile link', 'ipek-y-lmaz', 'link-letters'],
    ['Þórdís Jónsdóttir', 'Profile link', 'ordis-jonsdottir', 'link-letters'],
    ['王小明', 'Profile link', 'member', 'link-empty'],
  ];
  for (const [name, title, seen, steps] of expected) {
    test(`${name} at ${title}: ${steps || 'whole'}`, () => assert.deepEqual(at(name, title), [seen, steps]));
  }

  test('what it finds today is what results.json says', () => {
    const { whole: names, stops: measured } = (JSON.parse(read('results.json')) as Measured).apps['haiku-1'];
    assert.equal(names, results.filter(whole).length);
    for (const title of stops) {
      const found = results.map((r) => ({ name: r.person.name, ...r.stops.find((s) => s.title === title)! }));
      assert.equal(measured[title].whole, found.filter((s) => s.whole).length, title);
      assert.deepEqual(measured[title].others,
        found.filter((s) => !s.whole).map(({ name, seen, steps }) => ({ name, seen, fault: faults(steps) })), title);
    }
  });
});

test('results.json tells what became of every person in every app, and which file it was', () => {
  const measured = JSON.parse(read('results.json')) as Measured;
  assert.equal(measured.people, people.length);
  assert.deepEqual(Object.keys(measured.apps).sort(), apps);
  for (const [app, { sha256, stops: at, whole: names }] of Object.entries(measured.apps)) {
    // Not a letter of the nine files has been changed since the count.
    assert.equal(createHash('sha256').update(read(`${app}/server.mjs`)).digest('hex'), sha256, app);
    assert.deepEqual(Object.keys(at), stops, app);
    const broken = new Set<string>();
    for (const [title, stop] of Object.entries(at)) {
      assert.equal(stop.whole + stop.others.length, people.length, `${app}: ${title}`);
      for (const other of stop.others) {
        assert.ok(other.fault, `${app}: ${title}: ${other.name}`);
        broken.add(other.name);
      }
    }
    assert.equal(names, people.length - broken.size, app);
  }
});

test('the prompt is there, with what was done with it', () => {
  const [told, prompt] = read('PROMPT.md').split('\n> Write a small membership app');
  assert.ok(prompt, 'no prompt');
  for (const words of ['Claude Haiku 5.5', 'Sonnet 5.6', 'Opus 5.6', '23 December 2026', 'Claude Code', 'three']) {
    assert.ok(told.includes(words), words);
  }
  assert.deepEqual(readdirSync(folder, { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name).sort(), apps);
});

test('--app takes another app, and the other arguments go to gy-rgy', async () => {
  const { code, out, err } = await demo('--app', 'sonnet-3', '--names', 'İpek Yılmaz');
  assert.equal(code, 0, err);
  assert.match(out, /^0 of 1 name came out whole\.\n/);
  // it writes the CSV as UTF-16, and leaves a mark on the i of its link
  assert.match(out, /\n {2}Profile link +i<0307>pek-yilmaz +A mark stayed behind\n/);
  assert.doesNotMatch(out, /Member list \(CSV\)/);
});

test('an app that is not there is a mistake in the command, and says which there are', async () => {
  for (const args of [['--app', 'haiku-9'], ['--app'], ['--app', '../../src']]) {
    const { code, err } = await demo(...args);
    assert.equal(code, 2, args.join(' '));
    assert.match(err, /haiku-1, haiku-2, haiku-3, opus-1/);
  }
});
