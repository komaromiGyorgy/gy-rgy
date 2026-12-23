// Lays what came out under the right name, letter by letter.
import { letters } from './letters.ts';

export interface Cell {
  right: string;
  seen: string;
  /** Written in another way, and right all the same: a plain letter in a link. */
  fine?: boolean;
}

/** The pairs of equal letters, as long a run of them as possible. */
function matches(right: string[], seen: string[]): [number, number][] {
  const n = right.length;
  const m = seen.length;
  // best[i][j][run]: score of the rest, when the pair just before did (1) or did not (0) match.
  const best = Array.from({ length: n + 1 }, () => Array.from({ length: m + 1 }, () => [0, 0]));
  const take = (i: number, j: number, run: number) => (right[i] === seen[j] ? 10 + run + best[i + 1][j + 1][1] : -1);
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      for (const run of [0, 1]) {
        if (i === n || j === m) best[i][j][run] = i === n && j === m ? run : 0;
        else best[i][j][run] = Math.max(take(i, j, run), best[i + 1][j][0], best[i][j + 1][0]);
      }
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0, run = 1; i < n && j < m; ) {
    if (take(i, j, run) === best[i][j][run]) {
      pairs.push([i++, j++]);
      run = 1;
      continue;
    }
    if (best[i + 1][j][0] >= best[i][j + 1][0]) i++;
    else j++;
    run = 0;
  }
  return pairs;
}

const utf8 = new TextEncoder();

/** Shares unmatched output among unmatched letters: one each, or by the size of each letter in bytes. */
function share(right: string[], seen: string[]): string[] {
  if (right.length === seen.length) return seen;
  const sizes = right.map((letter) => utf8.encode(letter).length);
  const total = sizes.reduce((a, b) => a + b, 0);
  let used = 0;
  let from = 0;
  return sizes.map((size) => {
    used += size;
    const to = Math.round((used / total) * seen.length);
    const part = seen.slice(from, to).join('');
    from = to;
    return part;
  });
}

/** One cell per letter of the right name, with what stands in its place. */
export function align(right: string, seen: string): Cell[] {
  const r = letters(right);
  const s = letters(seen);
  const cells = r.map((letter) => ({ right: letter, seen: '' }));
  let i = 0;
  let j = 0;
  let extra = '';
  for (const [a, b] of [...matches(r, s), [r.length, s.length]]) {
    if (a > i) share(r.slice(i, a), s.slice(j, b)).forEach((part, k) => (cells[i + k].seen = part));
    // Output with no letter of its own goes with the letter before it.
    else if (b > j) {
      if (a > 0) cells[a - 1].seen += s.slice(j, b).join('');
      else extra = s.slice(j, b).join('');
    }
    if (a < r.length) cells[a].seen = extra + s[b];
    if (a < r.length) extra = '';
    i = a + 1;
    j = b + 1;
  }
  return cells;
}
