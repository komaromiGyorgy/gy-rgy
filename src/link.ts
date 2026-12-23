// Reads a link that was made from a name, and says which letters are still there. Nothing here needs Node.
import type { Cell } from './align.ts';
import { letters, plainForms } from './letters.ts';

export interface LinkReading {
  /** How many letters are still there, as they are or in plain form. */
  kept: number;
  /** The letters that are gone, each once. A part that is gone together is one piece. */
  lost: string[];
  /** Marks that stayed behind when their letter became a plain one. */
  marks: string[];
  /** Other letters stand where one is gone, so the name may have been broken before it became a link. */
  strange: boolean;
  /** The words of the name have changed places. */
  turned: boolean;
  /** What stands for each letter, or null when they cannot be set one under the other. */
  cells: Cell[] | null;
}

/** What one letter of the name became, and the best way on from there. */
interface Part {
  kind: 'kept' | 'lost' | 'between' | 'end';
  from: number;
  to: number;
  marks: string;
  cost: number;
  next: Part | null;
}

const inWord = /[\p{L}\p{N}\p{M}]/u;
const mark = /\p{M}/u;

/** %C3%B6 as ö. Codes that are not good UTF-8 stay as they are. */
export const uncoded = (link: string): string => link.replace(/(?:%[0-9a-f]{2})+/gi, (codes) => {
  try {
    return decodeURIComponent(codes);
  } catch {
    return codes;
  }
});

// İ is the one letter that gets longer in lower case, by a mark that nobody sees.
const small = (char: string) => (char === 'İ' ? char : char.toLowerCase());

// Fewer letters lost is always better. Between two such ways, the one with fewer other letters in between.
const loss = 100;
const longestStandIn = 8;

/** Finds the way through the link that loses the fewest letters of the name. Only what stands around the name is free. */
function wayThrough(name: string, link: string[]): { start: number; parts: Part[] } {
  const low = link.map(small);
  const right = letters(name).map((letter) => ({
    between: !inWord.test(letter),
    ascii: /^[a-z0-9]$/i.test(letter),
    forms: [Array.from(letter, small), ...plainForms(letter).map((form) => Array.from(form))],
  }));
  const startsWord = (at: number) => at === 0 || !inWord.test(link[at - 1]);
  const known = new Map<number, Part | null>();

  // `cut` says that the rest of this word is gone. A to z only gets lost that way: no filter takes one out of the middle.
  const best = (i: number, at: number, cut: boolean): Part | null => {
    if (i === right.length) {
      // Behind the name there may be a number or an id.
      const free = at === link.length || startsWord(at) || !/[\p{L}\p{M}]/u.test(link[at]);
      return free ? { kind: 'end', from: at, to: at, marks: '', cost: 0, next: null } : null;
    }
    const key = (i * (link.length + 1) + at) * 2 + Number(cut);
    const before = known.get(key);
    if (before !== undefined) return before;
    let found: Part | null = null;
    const offer = (kind: Part['kind'], to: number, cost: number, cutNow = false, marks = '') => {
      const next = best(i + 1, to, cutNow);
      if (next && (!found || cost + next.cost < found.cost)) found = { kind, from: at, to, marks, cost: cost + next.cost, next };
    };
    let word = at;
    while (word < link.length && !inWord.test(link[word])) word++;
    if (right[i].between) offer('between', word, 0);
    else {
      for (const form of cut ? [] : right[i].forms) {
        if (!form.every((char, k) => low[word + k] === char)) continue;
        let to = word + form.length;
        while (to < link.length && mark.test(link[to])) to++;
        const marks = link.slice(word + form.length, to).join('');
        offer('kept', to, marks.length, false, marks);
      }
      if (cut || right[i].ascii) offer('lost', at, loss, true);
      else for (let to = word; to <= Math.min(link.length, word + longestStandIn); to++) offer('lost', to, loss + to - word);
    }
    known.set(key, found);
    return found;
  };

  let start = 0;
  let first: Part | null = null;
  for (let at = 0; at <= link.length; at++) {
    const way = startsWord(at) ? best(0, at, false) : null;
    if (way && (!first || way.cost < first.cost)) [first, start] = [way, at];
  }
  const parts: Part[] = [];
  for (let part = first; part; part = part.next) parts.push(part);
  return { start, parts };
}

export function readLink(name: string, seen: string): LinkReading {
  const words = name.normalize('NFC').split(' ');
  const link = Array.from(uncoded(seen));
  const orders = words.map((_, i) => [...words.slice(i), ...words.slice(0, i)].join(' '));
  let [right] = orders;
  let way = wayThrough(right, link);
  for (const order of way.parts[0].cost ? orders.slice(1) : []) {
    const other = wayThrough(order, link);
    if (other.parts[0].cost < way.parts[0].cost) [right, way] = [order, other];
  }
  const parts = way.parts.slice(0, -1);
  const text = (part: Part) => link.slice(part.from, part.to).join('');
  const count = parts.filter((part) => part.kind === 'kept').length;
  const strange = parts.some((part) => part.kind === 'lost' && inWord.test(text(part)));
  // With other letters in between, a few of them fit any name. That is another word, not what is left of this name.
  const chance = strange && count * 2 < (name.match(/[a-z]/gi) ?? []).length;
  const alone = way.start === 0 && way.parts.at(-1)!.from === link.length;
  return {
    kept: chance ? 0 : count,
    lost: [...new Set(parts.map((part, i) => (part.kind === 'lost' ? letters(right)[i] : ' ')).join('').split(' ')
      .flatMap((piece) => (/[a-z0-9]/i.test(piece) ? [piece] : letters(piece))))],
    marks: parts.flatMap((part) => Array.from(part.marks)),
    strange,
    turned: right !== orders[0],
    cells: alone && !chance && right === orders[0] ? letters(right).map((letter, i) => ({
      right: letter, seen: text(parts[i]), fine: parts[i].kind !== 'lost' && !parts[i].marks,
    })) : null,
  };
}
