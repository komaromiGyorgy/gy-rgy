// Takes each person through every stop and says what became of the name.
import { homedir } from 'node:os';
import { explain, findName, type Explanation } from './explain.ts';
import { people, person as newPerson, type Person } from './people.ts';

export interface RunContext {
  url: string;
  /** Downloads a path under `url`. Throws with the status when the answer is not a success. */
  get(path: string): Promise<Buffer>;
  /** The same, as text in the character set the answer names, or UTF-8. */
  text(path: string): Promise<string>;
  /** Something to close when the run is over. */
  onEnd(close: () => Promise<unknown>): void;
}

export interface Reading {
  text: string;
  notes?: string[];
  /** The text is a whole page or file, so what it holds instead of the name cannot be told. */
  document?: boolean;
}

export interface Stop {
  title: string;
  read(person: Person, run: RunContext): Promise<Reading>;
}

export interface Result {
  person: Person;
  stops: { title: string; seen: string | null; steps: { id: string; title: string }[]; notes: string[]; error?: string }[];
}

export interface Config {
  url: string;
  stops: Stop[];
  names?: string[];
}

function choose(name: string, i: number): Person {
  const wanted = name.normalize('NFC').trim();
  const known = people.find((p) => p.name === wanted);
  if (known) return known;
  const words = wanted.split(' ');
  const family = words.length > 1 ? words.at(-1)! : '';
  const given = words.length > 1 ? words.slice(0, -1).join(' ') : wanted;
  return newPerson(wanted, family, given, 'Asked for', 'This name was given for this run.', people.length + i + 1);
}

/** Decodes as a browser would: by the header, then by a meta tag near the top, then as UTF-8. */
function decode(bytes: Buffer, type: string): string {
  const named = /charset\s*=\s*"?([\w.:-]+)/i;
  const label = (named.exec(type) ?? named.exec(bytes.subarray(0, 1024).toString('latin1').match(/<meta\b[^>]*charset[^>]*>/i)?.[0] ?? ''))?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label ?? 'utf-8');
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  return decoder.decode(bytes, { stream: true }) + decoder.decode();
}

async function download(url: string, path: string): Promise<{ bytes: Buffer; type: string }> {
  const target = new URL(path, url);
  let response: Response;
  try {
    response = await fetch(target, { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    throw new Error(`could not reach ${target}: ${cause?.code || cause?.message || (error as Error).message}`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${target.pathname}`);
  return { bytes: Buffer.from(await response.arrayBuffer()), type: response.headers.get('content-type') ?? '' };
}

/** Looks for the name in the text as it is. In a page or a mail it can go on in the next line, so there it looks again with line breaks and no-break spaces as spaces. */
function search({ text, document }: Reading, name: string): Explanation | null {
  const asIs = findName(text, name);
  if (asIs?.steps.length || !document || !/[\n\xa0]/.test(text)) return asIs;
  const joined = findName(text.replace(/\s+/g, ' '), name);
  // Two table cells or JSON values next to each other are not a changed order.
  const chance = joined?.steps.some((step) => step.id === 'order');
  return joined?.steps.length && !chance ? joined : asIs ?? (chance ? null : joined);
}

/** What became of the name, given what one stop read. */
export function judge(name: string, reading: Reading): { seen: string | null; steps: { id: string; title: string }[]; notes: string[] } {
  const notes = reading.notes ?? [];
  const text = reading.text.trim();
  if (text === name) return { seen: name, steps: [], notes };
  // A short single line is this person's part, and is explained as a whole, up to three steps.
  const short = text !== '' && !text.includes('\n') && text.length <= name.length * 12 + 20;
  const found = (short ? explain(name, text) : null) ?? search(reading, name);
  if (found) return { seen: found.seen, steps: found.steps.map(({ id, title }) => ({ id, title })), notes };
  if (short && !reading.document && text.length <= name.length * 2 + 10) return { seen: text, steps: [], notes };
  return { seen: null, steps: [], notes: [...notes, 'not found'] };
}

/** An error as one line, without the reader's home folder in it. */
const oneLine = (error: unknown) =>
  String((error as Error)?.message ?? error).split('\n')[0].replaceAll(homedir(), '~');

export async function run(config: Config): Promise<Result[]> {
  const ends: (() => Promise<unknown>)[] = [];
  const context: RunContext = {
    url: config.url,
    get: async (path) => (await download(config.url, path)).bytes,
    text: async (path) => {
      const { bytes, type } = await download(config.url, path);
      return decode(bytes, type);
    },
    onEnd: (close) => ends.push(close),
  };
  const results: Result[] = [];
  try {
    for (const person of config.names ? config.names.map(choose) : people) {
      const stops: Result['stops'] = [];
      for (const stop of config.stops) {
        try {
          stops.push({ title: stop.title, ...judge(person.name, await stop.read(person, context)) });
        } catch (error) {
          stops.push({ title: stop.title, seen: null, steps: [], notes: [], error: oneLine(error) });
        }
      }
      results.push({ person, stops });
    }
  } finally {
    for (const close of ends) await close();
  }
  return results;
}
