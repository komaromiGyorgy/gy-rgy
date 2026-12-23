// Works backwards from what came out to the shortest chain of damages that gives it.
import {
  central, console437, console850, couldShift, cyrillic, damages, encode, mac, turkish, western, type CodePage, type Damage,
} from './damage.ts';
import { letters } from './letters.ts';
import { readLink } from './link.ts';

export interface Explanation {
  steps: Damage[];
  seen: string;
}

interface Form {
  text: string;
  steps: Damage[];
}

/** The texts one more damage can make, in catalogue order. Stops early at `wanted`. */
function further(from: Form[], known: Set<string>, limit: number, wanted?: string): Form[] {
  const next: Form[] = [];
  for (const form of from) {
    // Text drawn into a PDF goes no further.
    if (form.steps.at(-1)?.id === 'hex-shift') continue;
    for (const damage of damages) {
      if (wanted !== undefined && damage.id === 'hex-shift' && !couldShift(form.text, wanted)) continue;
      for (const text of damage.apply(form.text)) {
        if (known.has(text) || text.length > limit) continue;
        known.add(text);
        next.push({ text, steps: [...form.steps, damage] });
        if (text === wanted) return next;
      }
    }
  }
  return next;
}

// The number of texts grows with the square of the length, so very long input gets shorter chains.
const longForThree = 60;
const longForTwo = 200;

/** All the texts that one damage, then two, can make from `right`. Shorter chains come first. */
function forms(right: string, wanted?: string): Form[][] {
  const known = new Set([right]);
  const limit = right.length * 30;
  const one = further([{ text: right, steps: [] }], known, limit, wanted);
  if (wanted !== undefined && one.at(-1)?.text !== wanted) {
    const fit = damages.find((damage) => damage.fits?.(right, wanted));
    if (fit) one.push({ text: wanted, steps: [fit] });
  }
  if (wanted !== undefined && one.at(-1)?.text === wanted) return [one];
  return right.length > longForTwo ? [one] : [one, further(one, known, limit, wanted)];
}

const goodUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The text that gives `seen` when its UTF-8 bytes are read in this code page. There is one at most. */
function beforeReading(seen: string, page: CodePage): string | null {
  const bytes = encode(seen, page);
  try {
    return bytes && goodUtf8.decode(Uint8Array.from(bytes));
  } catch {
    return null;
  }
}

const sameWords = (text: string): string => text.split(/[\s,]+/).filter(Boolean).sort().join(' ');
const sameCase = (text: string): string => text.toUpperCase().toLowerCase().normalize('NFC');

/**
 * Cheap tests that rule a damage out as the last step, so that a third step costs little.
 * Each may say yes when the answer is no, never the other way round.
 */
export function couldGive(seen: string): Record<string, false | ((input: string) => boolean)> {
  const has = (pattern: RegExp) => pattern.test(seen) && (() => true);
  const oneBytePerLetter = (input: string) => input.length === seen.length;
  // A wrong code page is undone exactly, so only one text can stand before it.
  const readIn = (...pages: CodePage[]) => {
    const before = pages.map((page) => beforeReading(seen, page)).filter((text) => text !== null);
    return before.length > 0 && ((input: string) => before.includes(input));
  };
  const storedIn = (page: CodePage) => {
    const before = encode(seen, western)?.map((byte) => page.chars[byte]).join('');
    return before !== undefined && ((input: string) => input === before);
  };
  const marked = /\p{M}/u.test(seen.normalize('NFD'));
  const apart = seen !== seen.normalize('NFC');
  const words = sameWords(seen);
  const folded = sameCase(seen);
  const head = seen.replace(/\uFFFD$/, '');
  const chars = Array.from(seen);
  const leftAfterDropping = (input: string) => {
    if (seen.length >= input.length) return false;
    let found = 0;
    for (const char of input) if (char === chars[found]) found++;
    return found === chars.length;
  };
  return {
    'utf8-as-1252': readIn(western),
    'utf8-as-1250': readIn(central),
    'utf8-as-1251': readIn(cyrillic),
    'utf8-as-mac': readIn(mac),
    'utf8-as-console': readIn(console437, console850),
    'utf8-as-gbk': has(/[\u2e80-\u9fff\uE000-\uF8FF\uFFFD]/),
    '1250-as-1252': storedIn(central),
    '1254-as-1252': storedIn(turkish),
    'not-utf8': has(/\uFFFD/),
    'question-marks': has(/\?/),
    'low-byte': oneBytePerLetter,
    // Trying every place where the font may split a text is slow, so it is never the third step.
    'hex-shift': false,
    'no-accents': !marked && (() => true),
    'letters-dropped': leftAfterDropping,
    slug: has(/^[a-z0-9-]*$/),
    'link-letters': has(/^[a-z0-9-]*$/),
    'link-empty': has(/^-?$/),
    'mark-left': has(/i\u0307/),
    'html-entities': has(/&/),
    escaped: has(/\\|''/),
    umlauts: has(/ae|oe|ue|ss|aa/i),
    'url-codes': has(/[%+]/),
    'json-escapes': has(/\\u/),
    'mail-word': has(/=\?/),
    'quoted-printable': has(/=/),
    decomposed: apart && (() => true),
    cedilla: has(/[ŞşŢţ]/),
    cut: (input) => input.startsWith(head),
    // The lengths are compared first: ß and İ are the few letters whose case changes theirs.
    capitals: (input) => Math.abs(input.length - seen.length) <= 3 && sameCase(input) === folded,
    order: (input) => Math.abs(input.length - seen.length) <= 2 && sameWords(input) === words,
  };
}

/**
 * The shortest chain of at most three damages that turns `right` into exactly `seen`.
 * Names longer than 60 characters get two steps, longer than 200 get one.
 */
export function explain(right: string, seen: string): Explanation | null {
  const name = right.normalize('NFC');
  if (seen === name) return { steps: [], seen };
  const levels = forms(name, seen);
  for (const level of levels) {
    const hit = level.find((form) => form.text === seen);
    if (hit) return { steps: hit.steps, seen };
  }
  // Nothing at all is left only when the one step that does it says so.
  if (seen === '' || name.length > longForThree) return null;
  const could = couldGive(seen);
  const last = damages.flatMap((damage) => {
    const test = could[damage.id];
    return test ? [{ damage, test }] : [];
  });
  for (const form of levels[1]) {
    if (form.steps.at(-1)?.id === 'hex-shift') continue;
    for (const { damage, test } of last) {
      if (test(form.text) && damage.apply(form.text).includes(seen)) return { steps: [...form.steps, damage], seen };
    }
  }
  return null;
}

/** The text after each step, starting with the right name, or null if the steps do not give `seen`. */
export function trace(right: string, steps: Damage[], seen: string): string[] | null {
  const walk = (text: string, i: number): string[] | null => {
    if (i === steps.length) return text === seen ? [text] : null;
    for (const next of steps[i].apply(text)) {
      const rest = walk(next, i + 1);
      if (rest) return [text, ...rest];
    }
    return i === steps.length - 1 && steps[i].fits?.(text, seen) ? [text, seen] : null;
  };
  return walk(right.normalize('NFC'), 0);
}

/** What stood before and after each step. A link is read and not made again, so its faults all speak of the same two texts. */
export function passages(right: string, steps: Damage[], seen: string): [before: string, after: string][] {
  const texts = trace(right, steps, seen);
  return steps.map((_, i) => (texts ? [texts[i], texts[i + 1]] : [right, seen]));
}

// NUL is what a PDF holds for a letter its font lacks, so the word goes on past it.
const joins = /[\p{L}\p{N}\p{M}\0]/u;

/** Where `form` stands in `text` on its own, not inside a longer word. */
function places(text: string, form: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(form); at !== -1; at = text.indexOf(form, at + 1)) {
    const before = Array.from(text.slice(Math.max(0, at - 2), at)).at(-1) ?? '';
    const after = Array.from(text.slice(at + form.length, at + form.length + 2))[0] ?? '';
    if (!joins.test(before) && !joins.test(after)) found.push(at);
  }
  return found;
}

/** A sign with a letter straight after it: in O’Connor the word does not end at the O. */
const goesOn = /^[^\s\p{L}\p{N}]+\p{L}/u;

/** An ordinary word that may stand near a one-word name, such as rose near Rose or Martin near Martina. */
function commonWord(name: string, form: Form): boolean {
  return !name.includes(' ') && /^\p{L}+$/u.test(form.text) &&
    form.steps.every((step) => step.id === 'capitals' || step.id === 'cut');
}

/** A heading in capitals, or a link that stands in the text. Next to a whole copy of the name neither is damage. */
function besideTheName(name: string, form: Form): boolean {
  if (form.text === name.toUpperCase()) return true;
  return ['slug', 'link-letters', 'link-empty'].includes(form.steps.at(-1)!.id) && !readLink(name, form.text).strange;
}

/** Forms that are too likely to turn up by chance, or to be a shorter way of writing the name. */
function tooWeak(name: string, form: Form): boolean {
  const text = form.text;
  if (text.length < 2 || !text.trim()) return true;
  // Two punctuation marks can be anything, unless they are what stands for a lost letter.
  if (!joins.test(text) && Array.from(text).length < 3 && !/^[?\uFFFD]+$/.test(text)) return true;
  if (!form.steps.some((step) => step.id === 'cut')) return false;
  if (` ${name} `.includes(` ${text.trim()} `)) return true;
  const length = letters(name).length;
  return letters(text).length < Math.min(length - 1, Math.max(4, Math.ceil(length / 2)));
}

/**
 * Looks in a longer text for the name, or for anything at most two damages can make of it.
 * A damaged copy is reported even when a whole one is there too, unless it is only a heading in capitals or a link.
 */
export function findName(text: string, right: string): Explanation | null {
  const name = right.normalize('NFC');
  const taken = places(text, name).map((at) => [at, at + name.length]);
  const whole = taken.length > 0;
  const found: { form: Form; at: number[] }[] = [];
  for (const form of forms(name).flat()) {
    if (tooWeak(name, form) || (whole && commonWord(name, form))) continue;
    const at = places(text, form.text);
    if (!at.length) continue;
    // What is no damage takes its place in the text, so that a part of it is not taken for a name cut short.
    if (whole && besideTheName(name, form)) taken.push(...at.map((from) => [from, from + form.text.length]));
    else found.push({ form, at });
  }
  let best: Explanation | null = null;
  for (const { form, at } of found) {
    if (best && form.text.length <= best.seen.length) continue;
    const cut = form.steps.some((step) => step.id === 'cut');
    const free = at.some((from) => {
      const to = from + form.text.length;
      return !(cut && goesOn.test(text.slice(to, to + 8))) && !taken.some(([start, end]) => from < end && start < to);
    });
    if (free) best = { steps: form.steps, seen: form.text };
  }
  return best ?? (whole ? { steps: [], seen: name } : null);
}
