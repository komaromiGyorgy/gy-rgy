// What a project's own functions make of a name, without a server. Used by `gy-rgy try`.
import type { Person } from '../people.ts';
import type { Reading, Stop } from '../run.ts';
import { encodingOf } from './csv.ts';
import { htmlText } from './html.ts';
import { readMail } from './mail.ts';
import { readPdf } from './pdf.ts';

type Make = (person: Pick<Person, 'name' | 'given' | 'family' | 'email'>) => unknown;

/** A mail starts with header lines, and one of them is Subject, To or MIME-Version. */
function isMail(text: string): boolean {
  const head = text.split(/\r?\n\r?\n/, 1)[0].split(/\r?\n/);
  return head.every((line) => /^(?:[\w-]+:|[ \t])/.test(line)) && head.some((line) => /^(?:subject|to|mime-version):/i.test(line));
}

/** What came back says by itself how it is to be read. */
async function reading(made: unknown): Promise<Reading> {
  if (typeof made !== 'string' && !(made instanceof Uint8Array)) {
    const what = made == null ? String(made) : `${typeof made === 'object' ? 'an' : 'a'} ${typeof made}`;
    throw new Error(`it returned ${what}, not a string or a Buffer`);
  }
  // Some libraries give a PDF as a string with one byte in each character.
  const bytes = typeof made !== 'string' ? Buffer.from(made) : Buffer.from(made, made.startsWith('%PDF') ? 'latin1' : 'utf8');
  if (bytes.subarray(0, 4).toString('latin1') === '%PDF') return readPdf(bytes);
  const text = typeof made === 'string' ? made : new TextDecoder(encodingOf(bytes)).decode(bytes);
  if (isMail(text)) return readMail(bytes);
  // Only what a link is made of, or an address as a whole.
  if (/^(?:[a-z0-9-]*|(?:https?:\/\/|\/)\S*)$/.test(text)) return { text, link: true };
  // In HTML an escaped apostrophe is right.
  if (/^\s*<[!?a-z]/i.test(text)) return { text: htmlText(text) ?? '', document: true };
  return { text, document: text.trim().includes('\n') };
}

/** One stop for each function that a module exports. Other exports are left out. */
export function madeBy(module: Record<string, unknown>): Stop[] {
  return Object.entries(module)
    .filter((entry): entry is [string, Make] => typeof entry[1] === 'function')
    .map(([title, make]) => ({
      title: title === 'default' ? make.name : title,
      read: async ({ name, given, family, email }) => reading(await make({ name, given, family, email })),
    }));
}
