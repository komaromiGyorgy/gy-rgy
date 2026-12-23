// Takes each person through every stop and says what became of the name.
import { homedir } from 'node:os';
import { byId, type Damage } from './damage.ts';
import { explain, findName, passages, type Explanation } from './explain.ts';
import { readLink } from './link.ts';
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
  /** The text is a link made from the name, so plain letters are right and only lost ones are damage. */
  link?: boolean;
}

export interface Stop {
  title: string;
  read(person: Person, run: RunContext): Promise<Reading>;
}

/** What became of a name at one stop. */
export interface Verdict {
  seen: string | null;
  /** Nothing is wrong: the name letter for letter, or a link with every letter in it. */
  whole: boolean;
  /** Present when the stop reads a link. */
  link?: true;
  /** The damage, in the order it happened. `letters` are those a link lost. */
  steps: { id: string; title: string; letters?: string[] }[];
  notes: string[];
}

export interface Result {
  person: Person;
  stops: ({ title: string; error?: string } & Verdict)[];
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

// Web addresses, e-mail addresses and paths. A name in one of them is part of the address, whatever it looks like there.
const addresses = new RegExp([
  /(?:https?:\/\/|www\.)[^\s<>"',;|]+/,
  // It is looked for once in each word. Trying again from every letter takes minutes when a picture stands in the text as base64.
  /(?<![^\s<>"'()@,;:|])[^\s<>"'()@,;:|]+@[^\s<>"'()@,;:|]+\.[^\s<>"'()@,;:|]+/,
  /(?<![^\s<>"'(:=,;|])(?:(?:[\w-]+\.)+[a-z]{2,})?\/[^\s<>"',;|]*/,
].map((part) => part.source).join('|'), 'gi');

/** Looks for the name in the text as it is. In a page or a mail it can go on in the next line, so there it looks again with line breaks and no-break spaces as spaces. */
function search(reading: Reading, name: string): Explanation | null {
  // Something has to stay in the place of an address, or the words on both sides of it could make a name.
  const without = reading.text.replace(addresses, ' | ');
  // When there is nothing else in a single value, the address is what became of the name.
  const text = reading.document || /[\p{L}\p{N}]/u.test(without) ? without : reading.text;
  const asIs = findName(text, name);
  if (asIs?.steps.length || !reading.document || !/[\n\xa0]/.test(text)) return asIs;
  const joined = findName(text.replace(/\s+/g, ' '), name);
  // Two table cells or JSON values next to each other are not a changed order.
  const chance = joined?.steps.some((step) => step.id === 'order');
  return joined?.steps.length && !chance ? joined : asIs ?? (chance ? null : joined);
}

const told = (name: string, steps: Damage[], seen: string): Verdict['steps'] =>
  passages(name, steps, seen).map(([before, after], i) => ({
    id: steps[i].id,
    title: steps[i].title,
    ...(steps[i].id === 'link-letters' && { letters: readLink(before, after).lost }),
  }));

function judgeLink(name: string, seen: string, notes: string[]): Verdict {
  const { kept, lost, marks, strange } = readLink(name, seen);
  if (kept && !lost.length && !marks.length) return { seen, whole: true, link: true, steps: [], notes };
  // With other letters in it, the link may have been made from a name that was broken before.
  const before = /[\p{L}\p{N}]/u.test(seen) && (strange || !kept) ? explain(name, seen) : null;
  const faults = [kept ? lost.length && 'link-letters' : 'link-empty', marks.length && 'mark-left'].filter((id) => typeof id === 'string');
  return { seen, whole: false, link: true, steps: told(name, before?.steps ?? faults.map(byId), seen), notes };
}

/** What became of the name, given what one stop read. */
export function judge(name: string, reading: Reading): Verdict {
  const notes = reading.notes ?? [];
  const text = reading.text.trim();
  if (reading.link) return judgeLink(name, text, notes);
  if (text === name) return { seen: name, whole: true, steps: [], notes };
  // A short single line is this person's part, and is explained as a whole, up to three steps.
  const short = text !== '' && !text.includes('\n') && text.length <= name.length * 12 + 20;
  const found = (short ? explain(name, text) : null) ?? search(reading, name);
  if (found) return { seen: found.seen, whole: !found.steps.length, steps: told(name, found.steps, found.seen), notes };
  if (short && !reading.document && text.length <= name.length * 2 + 10) return { seen: text, whole: false, steps: [], notes };
  return { seen: null, whole: false, steps: [], notes: [...notes, 'not found'] };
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
          stops.push({ title: stop.title, seen: null, whole: false, steps: [], notes: [], error: oneLine(error) });
        }
      }
      results.push({ person, stops });
    }
  } finally {
    for (const close of ends) await close();
  }
  return results;
}
