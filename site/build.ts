// Puts the page, its script and its styles into one file.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as bundle } from 'esbuild';
import { letterStyles } from '../src/report/row.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

export async function build(folder = join(here, 'dist')): Promise<string> {
  const { outputFiles } = await bundle({
    entryPoints: [join(here, 'page.ts')],
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    charset: 'utf8',
    write: false,
  });
  const script = outputFiles[0].text.replaceAll('</script', '<\\/script');
  const page = readFileSync(join(here, 'index.html'), 'utf8')
    .replace('/* letters */', () => letterStyles)
    .replace('<script></script>', () => `<script>\n${script}</script>`);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'index.html');
  writeFileSync(file, page);
  return file;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`wrote site/dist/${(await build()).split(/[\\/]/).at(-1)}`);
}
