import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import PostalMime from 'postal-mime';
import type { Person } from '../people.ts';
import type { Stop } from '../run.ts';
import { western } from '../damage.ts';
import { htmlText } from './html.ts';

export interface MailOptions {
  /** The .eml file written for this person. */
  file: (person: Person) => string;
  part?: 'subject' | 'to' | 'body';
}

/** Mail is often written a moment after the answer is sent, so a missing file is waited for. */
async function arrived(file: string): Promise<Buffer> {
  for (let tries = 0; ; tries++) {
    try {
      return await readFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (tries === 50) throw new Error(`no mail at ${file}`);
      await sleep(100);
    }
  }
}

// The mail parser decodes with TextDecoder, which on Node 22.18 gets 0x80 to 0x9F of Windows-1252 wrong.
const faultyDecoder = new TextDecoder('windows-1252').decode(Uint8Array.of(0x80)) !== '\u20ac';
const mended = (text: string) =>
  (faultyDecoder ? text.replace(/[\x80-\x9f]/g, (c) => western.chars[c.charCodeAt(0)]) : text);

export function mail(title: string, options: MailOptions): Stop {
  return {
    title,
    async read(person) {
      const message = await PostalMime.parse(await arrived(options.file(person)));
      if (options.part === 'subject') return { text: mended(message.subject ?? ''), document: true };
      if (options.part === 'to') {
        return { text: mended((message.to ?? []).map((to) => to.name || to.address).join(', ')) };
      }
      // Most mails carry the same text twice, plain and as HTML, and either can be the broken one.
      const parts = [message.text, message.html && htmlText(message.html)].filter(Boolean);
      return { text: mended(parts.join('\n')), document: true };
    },
  };
}
