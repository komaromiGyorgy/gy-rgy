// What the README and docs/faults.md show is what the tool does, down to the numbers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { damages } from '../src/damage.ts';
import { explain } from '../src/explain.ts';
import { people } from '../src/people.ts';
import { faultTable } from './fixture.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const readme = read('README.md');
const { apps } = JSON.parse(read('demo/apps/results.json')) as {
  apps: Record<string, { whole: number; stops: Record<string, { whole: number; others: { name: string; seen: string }[] }> }>;
};
const haiku = apps['haiku-1'];

function output(args: string[]): string {
  try {
    return execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' }).trimEnd();
  } catch (error) {
    return (error as { stdout: string }).stdout.trimEnd();
  }
}

/** The README breaks long lines, as a terminal would. */
const flat = (text: string) => text.replace(/\s+/g, ' ');

/** The commands in the text blocks, with the output shown under each. */
const shown = [...readme.matchAll(/^```text\n\$ (.+)\n([\s\S]+?)\n```$/gm)].map(([, command, out]) => ({ command, out }));

test('the output of the demo is what that command prints, names and all', () => {
  const demo = shown.filter(({ command }) => command.startsWith('npm run demo'));
  assert.equal(demo.length, 1);
  const names = /^npm run demo -- --names "([^"]+)"$/.exec(demo[0].command);
  assert.ok(names, demo[0].command);
  assert.equal(flat(demo[0].out), flat(output(['demo/run.ts', '--names', names[1]])));
  assert.match(demo[0].out, /Erd 2 w‘Qz/);
});

test('the answers of why are what gy-rgy why prints', () => {
  const answers = shown.filter(({ command }) => command.startsWith('npx gy-rgy why'));
  assert.ok(answers.some(({ command }) => command === 'npx gy-rgy why "György" "gy-rgy"'));
  for (const { command, out } of answers) {
    const [, right, seen] = /^npx gy-rgy why "([^"]+)" "([^"]+)"$/.exec(command)!;
    assert.equal(flat(out), flat(output(['src/cli.ts', 'why', right, seen])));
  }
});

test('what the README quotes from the app stands in its file, and on its badge', () => {
  const comment = /says `("[^`]+" -> "[^`]+")`/.exec(readme)![1];
  assert.match(read('demo/apps/haiku-1/server.mjs'), new RegExp(`^// .*${comment}\\nfunction slugify`, 'm'));
  const { seen } = haiku.stops['Badge (PDF)'].others.find(({ name }) => name === 'Łukasz Wójcik')!;
  assert.ok(readme.includes(`prints \`${seen}\` on the badge`), seen);
});

const inWords = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const all = Object.keys(apps);
const by = (...models: string[]) => all.filter((app) => models.includes(app.split('-')[0]));
/** How many of the names an app got right at one stop. */
const right = (app: string, stop: string) => apps[app].stops[stop].whole;
const badges = (some: string[]) => [...new Set(some.map((app) => right(app, 'Badge (PDF)')))].sort((a, b) => a - b).join(' or ');
const withFonts = by('sonnet', 'opus');
const models = ['haiku', 'sonnet', 'opus'];
const shownNames = /--names "([^"]+)"/.exec(readme)![1].split(',');

/** Every sentence of the README with a number in it, put together from results.json and the tool. */
const counted = [
  `${inWords[people.length]} made-up people sign up, and this is what happens to ${inWords[shownNames.length]} of them:`,
  `## The other ${inWords[all.length - 1]} apps`,
  `The demo app is one of ${inWords[all.length]}.`,
  `got the same prompt ${inWords[all.length / models.length]} times each, and this is what happened to the ${inWords[people.length]} names:`,
  `are right in all ${inWords[all.length]} apps.`,
  `is right for ${badges(by('haiku'))} of ${people.length} names in the ${inWords[by('haiku').length]} apps by Haiku.`,
  `The other ${inWords[withFonts.length]} look for a font on the machine and get ${badges(withFonts)} right.`,
  `is broken for at least one name in ${inWords[all.filter((app) => right(app, 'Profile link') < people.length).length]} of the apps.`,
  `**Everything is right** in ${inWords[all.filter((app) => apps[app].whole === people.length).length]} of them.`,
  `Node ${/\d+\.\d+/.exec(JSON.parse(read('package.json')).engines.node)![0]} or newer`,
  output(['src/cli.ts', '--help']).split('\n').at(-1)!,
];

test('every number in the README comes from results.json or from the tool', () => {
  for (const model of models) assert.equal(by(model).length, all.length / models.length);
  let rest = readme.replace(/^```[\s\S]*?^```$/gm, '').replace(/`[^`\n]*`/g, '').replace(/\]\([^)]*\)/g, ']');
  for (const sentence of counted) {
    const plain = sentence.replace(/`[^`\n]*`/g, '');
    const at = rest.toLowerCase().indexOf(plain.toLowerCase());
    assert.ok(at >= 0, `the README does not say: ${sentence}`);
    rest = rest.slice(0, at) + rest.slice(at + plain.length);
  }
  // names that hold a number and numbered headings, which are no count
  rest = rest.replace(/UTF-(?:8|16)|Haiku 5\.5|Sonnet 5\.6|Opus 5\.6|npm 12|^### \d\./gm, '');
  assert.deepEqual(rest.match(new RegExp(`\\d[\\d.,]*|\\b(?:${inWords.slice(2).join('|')})\\b`, 'gi')) ?? [], []);
});

test('what the README says about all apps at once is so', () => {
  for (const app of all) {
    for (const stop of ['Sign-up form', 'Member API', 'Welcome e-mail', 'Member list (CSV)']) assert.equal(right(app, stop), people.length, `${app}: ${stop}`);
    assert.equal(read(`demo/apps/${app}/server.mjs`).includes('/usr/share/fonts'), withFonts.includes(app), app);
  }
});

test('the README is short, and its links lead somewhere', () => {
  const words = readme.replace(/<details>.*?<\/details>/gs, '').split(/\s+/).filter(Boolean).length;
  assert.ok(words <= 1200, `${words} words that are not folded away`);
  assert.doesNotMatch(readme, /\b0 of/);
  for (const page of ['README.md', 'docs/faults.md']) {
    for (const [, target] of read(page).matchAll(/\]\(([^)]+)\)/g)) {
      if (!/^https:/.test(target)) assert.ok(existsSync(new URL(target, new URL(`../${page}`, import.meta.url))), `${page}: ${target}`);
    }
  }
});

test('every row of the table of faults is one the tool recognises, and none is missing', () => {
  assert.deepEqual(faultTable().map(({ title }) => title), damages.map((damage) => damage.title));
  for (const { title, right, seen } of faultTable()) {
    assert.deepEqual(explain(right, seen)?.steps.map((step) => step.title), [title], `${right} -> ${seen}`);
  }
});

test('the limits of the search are as docs/faults.md tells them', () => {
  const [, steps, forThree, forTwo] = /up to (\w+) steps[\s\S]*longer than (\d+) characters[\s\S]*longer than (\d+)/.exec(read('docs/faults.md'))!;
  assert.equal(steps, 'three');
  const long = (length: string, more = 0) => `Ő${'o'.repeat(Number(length) + more - 1)}`;
  // UTF-8 read as Windows-1252, and all capitals
  const twice = (name: string) => `Å\x90${name.slice(1).toUpperCase()}`;
  const chain = (name: string, seen: string) => explain(name, seen)?.steps.length;
  // and cut short on top of that
  assert.equal(chain(long(forThree), twice(long(forThree)).slice(0, -1)), 3);
  assert.equal(chain(long(forThree, 1), twice(long(forThree, 1)).slice(0, -1)), undefined);
  assert.equal(chain(long(forTwo), twice(long(forTwo))), 2);
  assert.equal(chain(long(forTwo, 1), twice(long(forTwo, 1))), undefined);
});
