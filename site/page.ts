// The page: two fields, and the answer under them.
import { byId } from '../src/damage.ts';
import { explain, passages } from '../src/explain.ts';
import { broken, columnWidth, escape, letter, lineUp, piece, spoken, width } from '../src/report/row.ts';
import { detail, fixLine, typed, visible } from '../src/report/text.ts';

const $ = (id: string) => document.getElementById(id)!;
const right = $('right') as HTMLInputElement;
const seen = $('seen') as HTMLInputElement;

function show(verdict: string, letters = '', reasons = '', units = 10): void {
  $('verdict').textContent = verdict;
  $('letters').innerHTML = letters;
  $('letters').style.setProperty('--u', units.toFixed(2));
  $('reasons').innerHTML = reasons;
}

function answer(): void {
  const name = right.value.normalize('NFC').trim();
  const came = typed(seen.value.trim());
  if (!name || !came) return show('');
  const found = explain(name, came);
  if (!found) return show('No known damage gives this. It may be a typing mistake.');
  if (!found.steps.length) return show('Nothing happened. The name came out whole.');

  const ids = found.steps.map((step) => step.id);
  const cells = lineUp(name, came, ids);
  const spokenLine = `Came out as ${visible(came)}. ${(cells ?? []).filter(broken).map(spoken).join('. ')}`;
  const letters = `<p class="sr">${escape(spokenLine)}</p>` + (cells
    ? `<div class="line" translate="no" aria-hidden="true">${cells.map((cell) =>
      `<span class="l${broken(cell) ? ' x' : ''}">${letter(cell)}</span>`).join('')}</div>`
    : `<p class="one" translate="no" aria-hidden="true">${piece(name, came)}</p>`);
  // The letters shrink to fit one line, down to a size that can still be read. Past that they wrap.
  const units = Math.min(cells ? cells.reduce((sum, cell) => sum + columnWidth(cell), 0) : width(visible(came)), 24);

  const texts = passages(name, found.steps, came);
  const reasons = ids.map(byId).map((step, i) => {
    const line = detail(step, ...texts[i]);
    return (ids.length > 1 ? `<h2>${escape(step.title)}</h2>` : '') +
      (line ? `<p>${escape(visible(line))}</p>` : '') + `<p>${escape(step.what)}</p><p>${escape(fixLine(step))}</p>`;
  }).join('');
  show(found.steps.map((step) => step.title).join(', then '), letters, reasons, units);
}

// Whether the fields hold the example that the page starts with, and nobody has asked anything yet.
let untouched = false;

/** Puts the names from the address into the fields. Without any, the first example shows what the page does. */
function fromAddress(): void {
  const values = new URLSearchParams(location.hash.slice(1));
  untouched = !values.has('right') && !values.has('seen');
  const example = document.querySelector('button')!.dataset;
  right.value = untouched ? example.right! : values.get('right') ?? '';
  seen.value = untouched ? example.seen! : values.get('seen') ?? '';
  answer();
}

function toAddress(): void {
  const values = new URLSearchParams({ right: right.value, seen: seen.value });
  history.replaceState(null, '', right.value || seen.value ? `#${values}` : location.pathname + location.search);
}

let waiting: ReturnType<typeof setTimeout>;
for (const field of [right, seen]) {
  field.addEventListener('click', () => untouched && field.select());
  field.addEventListener('input', () => {
    untouched = false;
    toAddress();
    clearTimeout(waiting);
    waiting = setTimeout(answer, 150);
  });
}
for (const button of document.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    untouched = false;
    right.value = button.dataset.right!;
    seen.value = button.dataset.seen!;
    toAddress();
    answer();
  });
}
addEventListener('hashchange', fromAddress);
fromAddress();
