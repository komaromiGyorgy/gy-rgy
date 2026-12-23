// What happened, in words. Nothing here needs Node, so the report and the page use it too.
import { central, console437, console850, cyrillic, encode, filtered, mac, turkish, western, type CodePage, type Damage } from '../damage.ts';
import { passages, type Explanation } from '../explain.ts';
import { letters } from '../letters.ts';
import { readLink, uncoded } from '../link.ts';
import type { Result, Verdict } from '../run.ts';

const utf8 = new TextEncoder();
const hex = (number: number, width = 2) => number.toString(16).toUpperCase().padStart(width, '0');
const code = (char: string) => char.codePointAt(0)!;
const codes = (text: string) => Array.from(text, (c) => 'U+' + hex(code(c), 4)).join(' ');
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// Characters that take no place or look like a plain space, those that turn the text round, and a second dot on an i.
const unseen = /[\x80-\xa0\xad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]|(?<=i)\u0307/g;
const number = (char: string) => hex(code(char), code(char) > 0xff ? 4 : 2);

/** Control characters as their picture, so that they can be read and cannot do anything, and other unseen ones as their number. */
export function visible(text: string): string {
  return text
    .replace(/[\x00-\x1f]/g, (c) => String.fromCharCode(0x2400 + code(c)))
    .replace(/\x7f/g, '\u2421')
    .replace(unseen, (c) => `<${number(c)}>`);
}

/** The other way: a picture of a control character, copied from a report, is that character. */
export function typed(text: string): string {
  return text.replace(/[\u2400-\u241f]/g, (c) => String.fromCharCode(code(c) - 0x2400)).replace(/\u2421/g, '\x7f')
    .replace(/<([0-9A-F]{2}|[0-9A-F]{4})>/g, (all, digits) => {
      const char = String.fromCharCode(parseInt(digits, 16));
      return visible(`i${char}`) === `i${all}` ? char : all;
    });
}

// How each way of reading UTF-8 wrongly is told: with which code pages, and in which words.
const readWrongly: Record<string, [page: CodePage, how: string][]> = {
  'utf8-as-1252': [[western, 'Read as Windows-1252']],
  'utf8-as-1250': [[central, 'Read as Windows-1250']],
  'utf8-as-1251': [[cyrillic, 'Read as Windows-1251']],
  'utf8-as-mac': [[mac, 'Read as Mac Roman']],
  'utf8-as-console': [[console437, 'Shown in code page 437'], [console850, 'Shown in code page 850']],
};
const signs: Record<string, string> = { ' ': 'the space', "'": 'the apostrophe', '-': 'the hyphen' };

const invisible = (char: string) => /[\p{Cc}\p{Cf}\p{Z}]/u.test(char);
const sign = (char: string) => (invisible(char) ? 'an invisible character' : char);

function lowByte(char: string, after: string): string {
  const low = char.charCodeAt(0) & 0xff;
  const read = after.includes(western.chars[low]) ? western.chars[low] : String.fromCharCode(low);
  const what = /\p{Cc}/u.test(read) ? 'a control character'
    : /\p{L}/u.test(read) ? `the letter ${read}`
    : /\p{N}/u.test(read) ? `the digit ${read}`
    : `the sign ${sign(read)}`;
  return `${char} is number ${char.charCodeAt(0)}, which does not fit in one byte. What is left is ${low}, ${what}.`;
}

/** One sentence about the letters themselves, or null when bytes and numbers would not help. */
export function detail(step: Damage, before: string, after: string): string | null {
  const chars = Array.from(before);
  const high = chars.find((c) => code(c) > 127);
  const big = chars.find((c) => code(c) > 255);
  const bytes = (c: string) => Array.from(utf8.encode(c), (b) => hex(b)).join(' ');
  switch (step.id) {
    case 'utf8-as-1252':
    case 'utf8-as-1250':
    case 'utf8-as-1251':
    case 'utf8-as-mac':
    case 'utf8-as-console': {
      if (!high) return null;
      const [page, how] = readWrongly[step.id].find(([page]) =>
        Array.from(utf8.encode(before), (b) => page.chars[b]).join('') === after) ?? readWrongly[step.id][0];
      const read = Array.from(utf8.encode(high), (b) => sign(page.chars[b]));
      return `${high} is stored as the bytes ${bytes(high)}. ${how}, they are ${list(read)}.`;
    }
    case 'utf8-as-gbk': {
      const first = high && Array.from(new TextDecoder('gbk').decode(utf8.encode(high)))[0];
      return first ? `${high} is stored as the bytes ${bytes(high)}. GBK reads two bytes to a letter, so the first is ${first}.` : null;
    }
    case '1250-as-1252':
    case '1254-as-1252': {
      const [page, name] = step.id === '1250-as-1252' ? [central, 'Windows-1250'] : [turkish, 'Windows-1254'];
      for (const c of chars) {
        const byte = page.bytes.get(c);
        if (byte !== undefined && western.chars[byte] !== c) {
          return `${c} is byte ${hex(byte)} in ${name}. In Windows-1252, byte ${hex(byte)} is ${sign(western.chars[byte])}.`;
        }
      }
      return null;
    }
    case 'letters-dropped': {
      const gone = filtered(before, after).map((c) => signs[c] ?? c);
      if (!gone.length) return null;
      // Only a word gets the capital of a sentence. An á has to stay an á.
      if (gone[0].startsWith('the ')) gone[0] = `T${gone[0].slice(1)}`;
      return `${list(gone)} ${gone.length > 1 ? 'are' : 'is'} gone. Everything else is still there.`;
    }
    case 'not-utf8': {
      const byte = high && (encode(high, western) ?? encode(high, central));
      return byte ? `${high} is byte ${hex(byte[0])}. On its own that is not UTF-8, so it is shown as \uFFFD.` : null;
    }
    case 'question-marks': {
      // The largest character set that gives this text says the most.
      const pages: [string, (c: string) => boolean][] = [
        ['Windows-1252', (c) => western.bytes.has(c)],
        ['Windows-1250', (c) => central.bytes.has(c)],
        ['ASCII', (c) => code(c) < 128],
      ];
      for (const [name, has] of pages) {
        if (chars.map((c) => (has(c) ? c : '?')).join('') !== after) continue;
        return `${chars.find((c) => !has(c))} is not in ${name}, so ? was written in its place.`;
      }
      return null;
    }
    case 'low-byte':
      return big ? lowByte(big, after) : null;
    case 'hex-shift':
      return big ? `${big} is number ${code(big)}, which is written as the hex digits ${hex(code(big))}. The font reads two to a letter.` : null;
    case 'decomposed': {
      const letter = letters(before).find((l) => l.normalize('NFD') !== l);
      return letter ? `${letter} is stored as ${codes(letter.normalize('NFD'))} instead of ${codes(letter)}.` : null;
    }
    case 'cedilla': {
      const at = chars.findIndex((c) => /[ȘșȚț]/.test(c));
      const became = Array.from(after)[at];
      return at < 0 ? null : `${chars[at]} (${codes(chars[at])}) became ${became} (${codes(became)}).`;
    }
    case 'slug':
      return 'Every letter is still there in plain form.';
    case 'link-letters': {
      const { lost } = readLink(before, after);
      return `${list(lost)} ${lost.length > 1 ? 'are' : 'is'} gone. The other letters are still there.`;
    }
    case 'mark-left': {
      const parted = letters(uncoded(after)).find((l) => /\p{M}/u.test(l) && !before.includes(l));
      const [plain, mark] = parted ?? '';
      const from = letters(before).find((l) => l.toLowerCase().normalize('NFD') === parted?.toLowerCase().normalize('NFD'));
      if (!mark || !from) return null;
      return `${from} became ${plain} and a separate mark, ${codes(mark)}. It looks like one letter, but an address then holds ${encodeURIComponent(mark)}.`;
    }
    case 'cut': {
      const left = letters(after.replace(/\uFFFD$/, '')).length;
      const half = after.endsWith('\uFFFD') ? ', and the next one is cut in half' : '';
      return `${left} of the ${letters(before).length} letters are left${half}.`;
    }
    case 'url-codes':
    case 'quoted-printable':
    case 'mail-word':
      return high ? `${high} is stored as the bytes ${bytes(high)} in UTF-8.` : null;
    default:
      return null;
  }
}

export const fixLine = (step: Damage) => `Fix: ${step.fix[0].toLowerCase()}${step.fix.slice(1)}`;

/** The answer of `gy-rgy why`. */
export function why(right: string, found: Explanation | null): string {
  if (!found) return 'No known damage gives this. It may be a typing mistake.';
  if (!found.steps.length) return 'Nothing happened. The name came out whole.';
  const texts = passages(right, found.steps, found.seen);
  return found.steps.map((step, i) => {
    const line = detail(step, ...texts[i]);
    return [`${i ? 'Then: ' : ''}${step.title}.`, line && visible(line), step.what, fixLine(step)]
      .filter(Boolean).join('\n');
  }).join('\n\n');
}

/** A name came out whole when nothing was wrong with it at any stop. */
export const whole = (result: Result) => result.stops.every((stop) => stop.whole);

/** The faults in a few words, with the letters a link lost. */
export const faults = (steps: Verdict['steps']): string =>
  steps.map(({ title, letters }) => (letters ? `${title}: ${letters.join(', ')}` : title)).join(', then ') || 'no known damage gives this';

export function headline(results: Result[]): string {
  return `${results.filter(whole).length} of ${results.length} ${results.length === 1 ? 'name' : 'names'} came out whole`;
}

const columns = (text: string, width: number) => text + ' '.repeat(Math.max(2, width - Array.from(text).length));

/** The answer of `gy-rgy run`: each name with the stops that broke it, then each fault once with its fix. */
export function report(results: Result[], damages: Damage[]): string {
  const out = [headline(results) + '.'];
  const toFix = new Map<string, { stop: string; step: string; names: number }>();
  const notes = new Map<string, { first: string; names: number }>();
  const titles = results.flatMap((r) => r.stops.map((s) => s.title.length));
  const stopWidth = Math.max(0, ...titles) + 2;
  for (const result of results) {
    const lines: string[] = [];
    for (const stop of result.stops) {
      for (const note of stop.notes.filter((n) => n !== 'not found')) {
        const known = notes.get(stop.title) ?? { first: note, names: 0 };
        notes.set(stop.title, { ...known, names: known.names + 1 });
      }
      if (stop.whole) continue;
      for (const { id } of stop.steps) {
        const fault = toFix.get(`${stop.title}\n${id}`) ?? { stop: stop.title, step: id, names: 0 };
        toFix.set(`${stop.title}\n${id}`, { ...fault, names: fault.names + 1 });
      }
      const said = stop.error ? `could not be read: ${stop.error}`
        : stop.seen === null ? 'not found'
        : columns(visible(stop.seen) || '(empty)', 24) + faults(stop.steps);
      lines.push(`  ${columns(stop.title, stopWidth)}${said}`);
    }
    out.push('', visible(result.person.name) + (lines.length ? '' : '  whole at every stop'), ...lines);
  }
  if (toFix.size) out.push('', 'What to fix');
  for (const fault of toFix.values()) {
    const damage = damages.find((d) => d.id === fault.step)!;
    const count = `${fault.names} ${fault.names === 1 ? 'name' : 'names'}`;
    out.push(`  ${fault.stop}: ${damage.title} (${count})`, `    ${fixLine(damage)}`);
  }
  if (notes.size) out.push('', 'Notes');
  for (const [stop, note] of notes) {
    const more = note.names > 1 ? ` The same goes for ${note.names - 1} more.` : '';
    out.push(`  ${stop}: ${visible(note.first)}${more}`);
  }
  return out.join('\n');
}
