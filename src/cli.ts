#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { damages } from './damage.ts';
import { explain } from './explain.ts';
import { html } from './report/html.ts';
import { report, typed, whole, why } from './report/text.ts';
import { run, type Config } from './run.ts';
import { madeBy } from './stops/made.ts';

const usage = `Usage:
  gy-rgy run [config] [--names "Name,Name"] [--html file] [--json]
  gy-rgy try <file>   [--names "Name,Name"] [--html file] [--json]
  gy-rgy why "<right name>" "<what came out>"

run follows names through a running app. The config is gy-rgy.config.js unless another file is named.
try gives names to every function that a file exports, and reads what comes back.
Exit code: 0 every name came out whole, 1 something broke, 2 wrong usage or a stop that could not be read.`;

class Usage extends Error {}

async function load(file: string): Promise<Record<string, unknown>> {
  try {
    return await import(pathToFileURL(resolve(file)).href);
  } catch (error) {
    throw new Usage(`could not load ${file}: ${(error as Error).message.split('\n')[0]}`);
  }
}

async function configIn(file: string): Promise<Config> {
  const config = (await load(file)).default as Config | undefined;
  if (typeof config?.url !== 'string' || !URL.canParse(config.url) || !config.stops?.length) {
    throw new Usage(`${file} has to export default { url, stops }`);
  }
  return config;
}

async function functionsIn(file: string): Promise<Config> {
  const stops = madeBy(await load(file));
  if (!stops.length) throw new Usage(`${file} exports no function`);
  return { url: '', stops };
}

async function follow(command: 'run' | 'try', args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { names: { type: 'string' }, json: { type: 'boolean' }, html: { type: 'string' } },
  });
  const [file = command === 'run' ? 'gy-rgy.config.js' : undefined, ...more] = positionals;
  if (!file || more.length) throw new Usage(`${command} takes one ${command === 'run' ? 'config file' : 'file'}`);
  const config = await (command === 'run' ? configIn(file) : functionsIn(file));
  const names = values.names?.split(',').map((name) => name.trim()).filter(Boolean);
  if (names && !names.length) throw new Usage('--names needs at least one name');
  const results = await run(names ? { ...config, names } : config);
  if (values.html) writeFileSync(values.html, html(results));
  console.log(values.json ? JSON.stringify(results, null, 2) : report(results, damages));
  if (results.some((r) => r.stops.some((s) => s.error))) return 2;
  return results.every(whole) ? 0 : 1;
}

async function main([command, ...rest]: string[]): Promise<number> {
  if (command === '--help' || command === '-h') {
    console.log(usage);
    return 0;
  }
  if (command === 'run' || command === 'try') return follow(command, rest);
  if (command === 'why' && rest.length === 2) {
    const right = rest[0];
    const seen = typed(rest[1]);
    const found = explain(right, seen);
    console.log(why(right, found));
    return found && !found.steps.length ? 0 : 1;
  }
  throw new Usage('');
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const known = error instanceof Usage || (error as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS');
  const message = (error as Error).message;
  if (!known) console.error(message);
  else console.error(message ? `${message}\n\n${usage}` : usage);
  // 1 means a broken name, so nothing else may exit with it.
  process.exitCode = 2;
}
