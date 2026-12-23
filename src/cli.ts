#!/usr/bin/env node
import { explain } from './explain.ts';
import { why } from './report/text.ts';

const usage = `Usage:
  gy-rgy why "<right name>" "<what came out>"`;

function main(args: string[]): number {
  const [command, ...rest] = args;
  if (command === '--help' || command === '-h') {
    console.log(usage);
    return 0;
  }
  if (command === 'why' && rest.length === 2) {
    const [right, seen] = rest;
    const found = explain(right, seen);
    console.log(why(right, found));
    return found && !found.steps.length ? 0 : 1;
  }
  console.error(usage);
  return 2;
}

process.exitCode = main(process.argv.slice(2));
