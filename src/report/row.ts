// One name set letter by letter, the way a proofreader marks it. Used by the report and the page.
// Nothing here needs Node.
import { align, type Cell } from '../align.ts';
import { byId, type Damage } from '../damage.ts';
import { passages } from '../explain.ts';
import { letters } from '../letters.ts';
import { readLink } from '../link.ts';
import type { Verdict } from '../run.ts';
import { detail, faults, fixLine, visible } from './text.ts';

export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const shown = (text: string) => escape(visible(text));

// Hebrew, Arabic and their neighbours: set letter by letter from the left, a name would stand backwards.
const rightToLeft = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

// What these make of a name has too little of its shape.
const unlike = new Set(['slug', 'link-empty', 'url-codes', 'mail-word', 'order']);

/** The cells under the right letters, or null when the two have too different a shape to line up. */
export function lineUp(right: string, seen: string, steps: string[]): Cell[] | null {
  if (steps.some((id) => unlike.has(id)) || rightToLeft.test(right)) return null;
  if (steps.at(-1) === 'link-letters') return steps.length === 1 ? readLink(right, seen).cells : null;
  const cells = align(right, seen);
  const same = cells.filter((cell) => cell.right === cell.seen).length;
  // PDF text that is out of step holds other letters, not these letters broken, until the font ends the run.
  if (steps.includes('hex-shift') && same < cells.length * 0.7) return null;
  if (same < cells.length * 0.3 && letters(seen).length !== cells.length) return null;
  return cells;
}

/** What a screen reader says for a broken letter. */
export function spoken({ right, seen }: Cell): string {
  const name = right === ' ' ? 'The space' : right;
  if (!seen) return `${name} is missing`;
  if (seen === ' ') return `${name} came out as a space`;
  if (/^\p{Cc}+$/u.test(seen)) return `${name} came out as a control character`;
  if (seen === '\uFFFD') return `${name} came out as a replacement mark`;
  if (seen !== right && seen.normalize('NFC') === right) return `${name} came out as two characters, a letter and a separate mark`;
  if (/^.[\u0300-\u036f]$/u.test(seen)) return `${name} came out as ${seen[0]} and a separate mark`;
  return `${name} came out as ${visible(seen)}`;
}

export const broken = (cell: Cell) => !cell.fine && cell.right !== cell.seen;

// A letter stored as letter and mark looks like the whole one, so the two are drawn apart.
const drawn = (cell: Cell) =>
  (broken(cell) && /^.[\u0300-\u036f]+$/u.test(cell.seen)
    ? Array.from(cell.seen, (c) => (/\p{M}/u.test(c) ? `\u25CC${c}` : c)).join(' ')
    : cell.seen);

/** The inside of one cell: the letter, and if it broke, the correction above it and a caret below. */
export function letter(cell: Cell): string {
  if (!broken(cell)) return `<span class="got">${cell.seen.trim() ? shown(cell.seen) : '&nbsp;'}</span>`;
  const got = visible(cell.seen).trim() ? shown(drawn(cell)) : '&nbsp;';
  return `<span class="fix" aria-hidden="true">${cell.right === ' ' ? '\u2423' : shown(cell.right)}</span>` +
    `<span class="got" aria-hidden="true">${got}</span><span class="caret" aria-hidden="true"></span>` +
    `<span class="sr">${escape(spoken(cell))}</span>`;
}

/** What cannot be read letter by letter, in one piece. Like a proofreader, it then gets the whole right name above it. */
export function piece(right: string, seen: string): string {
  // A whole sentence is not a name.
  if (seen.length > Math.max(40, right.length * 2)) return shown(seen);
  return `<span class="fix" aria-hidden="true">${escape(right)}</span><span class="wrong">${shown(seen)}</span>`;
}

const wide = /[\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\uff00-\uff60]/;

/** A generous guess at how wide text is, in units of the letter size. */
export function width(text: string): number {
  let sum = 0;
  for (const c of text.normalize('NFC')) {
    sum += wide.test(c) ? 1.05 : /[ijlI.,:;'|!()\[\] \u0131\u0130`‘’]/.test(c) ? 0.34 : /[frt\-]/.test(c) ? 0.42
      : /[mwMW%@Æœ…‰]/.test(c) ? 0.95 : /[\p{Lu}&#?=_+~<>]/u.test(c) ? 0.74 : 0.62;
  }
  return sum;
}

/** How wide the column under one letter has to be. */
export const columnWidth = (cell: Cell) =>
  broken(cell) ? Math.max(width(visible(drawn(cell))), width(cell.right) * 0.62, 0.55) + 0.26
    : Math.max(width(cell.right), width(cell.seen)) + 0.04;

/** The fault in plain words, with the cause and the fix folded away. */
export function explanation(right: string, seen: string, found: Verdict['steps']): string {
  if (!found.length) return '<p class="fault">No known damage gives this.</p>';
  const steps: Damage[] = found.map((step) => byId(step.id));
  const texts = passages(right, steps, seen);
  const body = steps.map((step, i) => {
    const line = detail(step, ...texts[i]);
    const title = steps.length > 1 ? `<h3>${escape(step.title)}</h3>` : '';
    return `${title}${line ? `<p>${shown(line)}</p>` : ''}<p>${escape(step.what)}</p><p>${escape(fixLine(step))}</p>`;
  }).join('');
  return `<p class="fault">${escape(faults(found))}</p>` +
    `<details><summary>Why, and the fix</summary>${body}</details>`;
}

export const letterStyles = `
:root { color-scheme: light; --ink: #111; --pen: #1a3fc4; --faint: #6b6b6b; --rule: #dcdcdc; }
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; background: #fff; color: var(--ink); font: 16px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.l { line-height: 1.15; text-align: center; position: relative; overflow-wrap: anywhere; }
.l.x { padding: 0 .1em; }
.got { display: block; white-space: pre-wrap; min-width: .2em; }
.fix { display: block; color: var(--pen); font-size: .62em; line-height: 1.1; }
.caret { display: block; position: absolute; left: 50%; bottom: -.2em; width: .22em; height: .22em; margin-left: -.11em;
  border: solid var(--pen); border-width: max(2px, .055em) 0 0 max(2px, .055em); transform: rotate(45deg); }
.wrong { border-bottom: max(2px, .055em) solid var(--pen); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.fault { margin: 0; }
summary { cursor: pointer; width: fit-content; text-decoration: underline; text-underline-offset: .22em; }
summary:hover { color: var(--pen); }
:focus-visible { outline: 2px solid var(--pen); outline-offset: 2px; }
details p { margin: .35rem 0; }
details h3 { font-size: inherit; margin: .6rem 0 0; }
`;
