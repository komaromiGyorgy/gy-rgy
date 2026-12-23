// The report: every name once for every stop. A whole name is plain text, a broken one is set letter by letter.
import { letters } from '../letters.ts';
import { readLink } from '../link.ts';
import type { Result } from '../run.ts';
import { broken, columnWidth, escape, explanation, letter, letterStyles, lineUp, piece, width } from './row.ts';
import { headline, visible } from './text.ts';

const styles = `${letterStyles}
main { max-width: 78rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
h1 { font-size: 2.5rem; line-height: 1.15; margin: 0 0 .6rem; }
.key { margin: 0; color: var(--faint); font-size: .875rem; }
.key .pen, .key .ink { font-weight: 600; }
.key .pen { color: var(--pen); }
.key .ink { color: var(--ink); }
section { margin-top: 3.25rem; border-top: 2px solid var(--ink); padding-top: .6rem; }
h2 { font-size: 1.25rem; margin: 0; overflow-wrap: anywhere; }
.why { margin: 0 0 .5rem; color: var(--faint); font-size: .875rem; }
/* stop, one column per letter, what is left over, explanation: the last starts at the same place for every name */
table { display: grid; grid-template-columns: 10rem repeat(var(--n), minmax(0, max-content)) minmax(0, 1fr) 20rem;
  --size: min(40px, calc((min(100vw, 78rem) - 34rem) / var(--u))); }
tbody { display: contents; }
tr { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; grid-template-rows: auto 1fr; align-items: end; padding: .45rem 0 .55rem; border-top: 1px solid var(--rule); }
th, td { padding: 0; display: block; min-width: 0; }
th { grid-column: 1; font-size: .875rem; font-weight: 400; text-align: left; align-self: end; padding: 0 .75rem .2rem 0; overflow-wrap: anywhere; }
td.l, td.one { font-size: var(--size); }
tr.whole td.one.text { color: var(--faint); }
td.one { grid-column: 2 / -2; contain: inline-size; line-height: 1.25; overflow-wrap: anywhere; white-space: pre-wrap; }
td.one.long { font-size: min(24px, calc(var(--size) * .72)); }
td.one.none { font-size: .875rem; color: var(--faint); align-self: end; padding-bottom: .2rem; }
/* it starts at the top and may grow past the letters, so opening it moves nothing */
td.say { grid-column: -2 / -1; grid-row: 1 / 3; font-size: .875rem; padding-left: 1.5rem; align-self: start; overflow-wrap: anywhere; }
.note { margin: 0; color: var(--faint); }
tr.ruler { visibility: hidden; height: 0; overflow: hidden; padding: 0; border: 0; }
@media (max-width: 48rem) {
  h1 { font-size: 1.75rem; }
  table { grid-template-columns: repeat(var(--n), minmax(0, max-content)) minmax(0, 1fr); --size: min(22px, calc((100vw - 2.75rem) / var(--u))); }
  th { grid-column: 1 / -1; font-weight: 600; padding: 0 0 .15rem; }
  td.one { grid-column: 1 / -1; }
  tr { grid-template-rows: none; }
  td.say { grid-column: 1 / -1; grid-row: auto; padding: .45rem 0 0; }
}
`;

function block(result: Result, number: number): string {
  const name = result.person.name;
  const right = letters(name);
  const widths = right.map((l) => width(l) + 0.04);
  const rows = result.stops.map((stop) => {
    const { whole } = stop;
    const notes = stop.notes.filter((n) => n !== 'not found').map((n) => `<p class="note">${escape(visible(n))}</p>`).join('');
    // Letter by letter there are gaps around a wide correction, which would look like damage in a whole name.
    const cells = whole || stop.seen === null ? null : stop.link ? readLink(name, stop.seen).cells
      : lineUp(name, stop.seen, stop.steps.map((s) => s.id));
    let middle: string;
    let say: string;
    if (stop.seen === null) {
      middle = `<td role="cell" class="one none">${stop.error ? `Could not be read: ${escape(visible(stop.error))}` : 'Not found'}</td>`;
      say = '';
    } else {
      const seen = `<span translate="no">${escape(visible(stop.seen))}</span>`;
      if (!stop.seen) {
        middle = '<td role="cell" class="one none">Empty</td>';
      } else if (cells) {
        cells.forEach((cell, i) => (widths[i] = Math.max(widths[i], columnWidth(cell))));
        middle = cells.map((cell) =>
          `<td role="cell" class="l${broken(cell) ? ' x' : ''}" translate="no">${letter(cell)}</td>`).join('');
      } else {
        const long = width(visible(stop.seen)) > width(name) * 1.5;
        const text = whole ? escape(visible(stop.seen)) : piece(name, stop.seen);
        middle = `<td role="cell" class="one text${long ? ' long' : ''}" translate="no">${text}</td>`;
      }
      say = !whole ? `<span class="sr">Came out as ${seen}.</span>${explanation(name, stop.seen, stop.steps)}`
        : stop.seen === name ? '<span class="sr">Came out whole.</span>'
        : `<span class="sr">Came out as ${seen}, with every letter still there.</span>`;
    }
    const kind = [whole ? 'whole' : 'hurt', cells ? 'aligned' : ''].join(' ').trim();
    return `<tr role="row" class="${kind}"><th role="rowheader" scope="row">${escape(stop.title)}</th>${middle}` +
      `<td role="cell" class="say">${say}${notes}</td></tr>`;
  });
  // An unseen row of the right letters keeps the columns open when no stop lines up.
  const ruler = `<tr class="ruler" aria-hidden="true"><th></th>${right.map((l) =>
    `<td class="ruled"><span class="got" style="font-size:var(--size)">${l === ' ' ? '&nbsp;' : escape(l)}</span></td>`).join('')}</tr>`;
  const units = widths.reduce((a, b) => a + b, 0) * 1.04;
  return `<section>
<h2 id="p${number}" translate="no">${escape(name)}</h2>
<p class="why">${escape(result.person.from)}. ${escape(result.person.why)}</p>
<table role="table" aria-labelledby="p${number}" style="--n:${right.length};--u:${units.toFixed(2)}"><tbody>
${rows.join('\n')}
${ruler}
</tbody></table>
</section>`;
}

/** One self-contained page with everything in it: no scripts, no fonts, no requests. */
export function html(results: Result[]): string {
  const title = headline(results);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>gy-rgy: ${title}</title>
<style>${styles}</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p class="key"><span class="ink">Black</span> is what the software printed. <span class="pen">Blue</span> is what was there before.</p>
${results.map(block).join('\n')}
</main>
</body>
</html>
`;
}
