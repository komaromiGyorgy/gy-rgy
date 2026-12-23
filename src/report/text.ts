// What happened, in words. Nothing here needs Node, so the report and the page use it too.
import { central, encode, letters, western, type Damage } from '../damage.ts';
import { trace, type Explanation } from '../explain.ts';

const utf8 = new TextEncoder();
const hex = (number: number, width = 2) => number.toString(16).toUpperCase().padStart(width, '0');
const code = (char: string) => char.codePointAt(0)!;
const codes = (text: string) => Array.from(text, (c) => 'U+' + hex(code(c), 4)).join(' ');
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** Control characters as their picture, so that they can be read and cannot do anything. */
export function visible(text: string): string {
  return text
    .replace(/[\x00-\x1f]/g, (c) => String.fromCharCode(0x2400 + code(c)))
    .replace(/\x7f/g, '\u2421')
    .replace(/[\x80-\x9f]/g, (c) => `<${hex(code(c))}>`);
}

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
    case 'utf8-as-1250': {
      if (!high) return null;
      const [page, name] = step.id === 'utf8-as-1252' ? [western, 'Windows-1252'] : [central, 'Windows-1250'];
      const read = Array.from(utf8.encode(high), (b) => sign(page.chars[b]));
      return `${high} is stored as the bytes ${bytes(high)}. Read as ${name}, they are ${list(read)}.`;
    }
    case '1250-as-1252':
      for (const c of chars) {
        const byte = central.bytes.get(c);
        if (byte !== undefined && western.chars[byte] !== c) {
          return `${c} is byte ${hex(byte)} in Windows-1250. In Windows-1252, byte ${hex(byte)} is ${sign(western.chars[byte])}.`;
        }
      }
      return null;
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
  const path = trace(right, found.steps, found.seen)!;
  return found.steps.map((step, i) => {
    const line = detail(step, path[i], path[i + 1]);
    return [`${i ? 'Then: ' : ''}${step.title}.`, line && visible(line), step.what, fixLine(step)]
      .filter(Boolean).join('\n');
  }).join('\n\n');
}
