import { extractTextItems, getDocumentProxy } from 'unpdf';
import type { Person } from '../people.ts';
import type { Reading, Stop } from '../run.ts';

export interface PdfOptions {
  path: (person: Person) => string;
}

interface Run {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Puts the pieces of a page back into lines: top to bottom, left to right, with a space only at a gap. */
export function joinRuns(runs: Run[]): string {
  const lines: Run[][] = [];
  for (const run of runs.filter((r) => r.str).sort((a, b) => b.y - a.y)) {
    const line = lines.at(-1);
    if (line && line[0].y - run.y < line[0].height / 2) line.push(run);
    else lines.push([run]);
  }
  return lines.map((line) => {
    let text = '';
    let end = -Infinity;
    for (const run of line.sort((a, b) => a.x - b.x)) {
      if (end > -Infinity && run.x - end > run.height * 0.15 && !text.endsWith(' ') && !run.str.startsWith(' ')) text += ' ';
      text += run.str;
      end = run.x + run.width;
    }
    return text.trim();
  }).filter(Boolean).join('\n');
}

/** Reads a PDF that is already there. */
export async function readPdf(bytes: Uint8Array): Promise<Reading> {
  const document = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  try {
    const { items } = await extractTextItems(document);
    return { text: items.map(joinRuns).join('\n'), document: true };
  } finally {
    await document.loadingTask.destroy();
  }
}

export function pdf(title: string, options: PdfOptions): Stop {
  return { title, read: async (person, run) => readPdf(await run.get(options.path(person))) };
}
