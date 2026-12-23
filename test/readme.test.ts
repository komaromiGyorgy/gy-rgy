// What the README shows is what the tool does.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { damages } from '../src/damage.ts';
import { explain } from '../src/explain.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

/** The text block that follows a line holding this command. */
function shown(command: string): string {
  const block = readme.split('```text\n').slice(1).map((part) => part.split('\n```')[0])
    .find((part) => part.startsWith(`$ ${command}\n`));
  assert.ok(block, `no output shown for ${command}`);
  return block.slice(command.length + 3);
}

function output(args: string[]): string {
  try {
    return execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' }).trimEnd();
  } catch (error) {
    return (error as { stdout: string }).stdout.trimEnd();
  }
}

test('the demo output is what that command prints, names and all', () => {
  const command = /^\$ (npm run demo -- --names "([^"]+)")$/m.exec(readme);
  assert.ok(command, 'no demo output shown');
  assert.equal(shown(command[1]), output(['demo/run.ts', '--names', command[2]]));
});

test('the why output is what gy-rgy why prints', () => {
  assert.equal(shown('gy-rgy why "Erdős" "ErdQs"'), output(['src/cli.ts', 'why', 'Erdős', 'ErdQs']));
});

test('every row of the table is a fault the tool recognises', () => {
  const rows = [...readme.matchAll(/^\| ([^|]+) \| `([^`]+)` \| `([^`]+)`[^|]* \|/gm)];
  assert.equal(rows.length, damages.length);
  for (const [, title, right, cameOut] of rows) {
    // The stored-differently row looks the same on both sides, so it is made here.
    const seen = cameOut === right ? right.normalize('NFD') : cameOut;
    assert.deepEqual(explain(right, seen)?.steps.map((step) => step.title), [title.trim()], `${right} -> ${cameOut}`);
  }
});
