import { readFile } from 'node:fs/promises';
import { byId } from '../damage.ts';
import type { Person } from '../people.ts';
import type { Stop } from '../run.ts';

export interface CsvOptions {
  /** Where to download the list from. */
  path?: string;
  /** Or the file it was written to. */
  file?: string;
}

/** Rows of cells, as in RFC 4180. The separator is whichever of , ; and tab the first line uses most. */
export function parseCsv(text: string): string[][] {
  // Quoted text is left out of the count: a heading can hold a comma of its own.
  const first = text.replace(/"[^"]*"/g, '').split('\n', 1)[0];
  const [separator] = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      rows.push([...row, cell.replace(/\r$/, '')]);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** The cells that hold this person's name: by the column headings, or all but the address and number. */
function nameIn(rows: string[][], person: Person): string | null {
  const [header = [], ...body] = rows;
  const row = body.find((cells) => cells.includes(person.email)) ?? body.find((cells) => cells.includes(person.id));
  if (!row) return null;
  for (const heading of [/^(full[ _-]?)?name$/i, /^((first|last|given|family|sur|middle)[ _-]?name|given|family)$/i]) {
    const columns = row.filter((_, i) => heading.test(header[i]?.trim() ?? ''));
    if (columns.length) return columns.join(' ');
  }
  return row.filter((cell) => cell !== person.email && cell !== person.id).join('\n');
}

/** The encoding a file names itself, with the byte order mark of UTF-16, or else UTF-8. */
export function encodingOf(bytes: Buffer): string {
  const start = bytes.subarray(0, 2).toString('hex');
  return start === 'fffe' ? 'utf-16le' : start === 'feff' ? 'utf-16be' : 'utf-8';
}

function isUtf8(bytes: Buffer): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function csv(title: string, options: CsvOptions): Stop {
  if (!options.path === !options.file) throw new Error('csv() needs a path or a file, not both');
  return {
    title,
    async read(person, run) {
      const bytes = options.path ? await run.get(options.path) : await readFile(options.file!);
      const marked = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
      const encoding = encodingOf(bytes);
      const all = new TextDecoder(encoding).decode(bytes);
      const named = nameIn(parseCsv(all), person);
      const text = named ?? all;
      const reading = { text, document: named === null };
      // Excel goes by the byte order mark, so there is nothing to warn of.
      if (encoding !== 'utf-8') return reading;
      if (!isUtf8(bytes)) return { ...reading, notes: ['The file is not UTF-8.'] };
      const name = text.includes(person.name) ? person.name : text;
      const [excel] = byId('utf8-as-1250').apply(name);
      if (marked || !excel || name.includes('\n')) return reading;
      return { ...reading, notes: [`Excel on a Hungarian Windows opens this as ${excel}, because the file has no byte order mark.`] };
    },
  };
}
