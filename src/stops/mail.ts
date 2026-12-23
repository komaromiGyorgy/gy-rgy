import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import PostalMime from 'postal-mime';
import type { Person } from '../people.ts';
import type { Stop } from '../run.ts';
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

export function mail(title: string, options: MailOptions): Stop {
  return {
    title,
    async read(person) {
      const message = await PostalMime.parse(await arrived(options.file(person)));
      if (options.part === 'subject') return { text: message.subject ?? '' };
      if (options.part === 'to') {
        return { text: (message.to ?? []).map((to) => to.name || to.address).join(', ') };
      }
      return { text: message.text ?? htmlText(message.html ?? '') ?? '', document: true };
    },
  };
}
