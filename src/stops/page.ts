import type { Person } from '../people.ts';
import type { Stop } from '../run.ts';
import { htmlText } from './html.ts';

export interface PageOptions {
  path: (person: Person) => string;
  /** A tag, #id or .class selector, such as "span.name". The whole page when left out. */
  pick?: string;
}

export function page(title: string, options: PageOptions): Stop {
  return {
    title,
    async read(person, run) {
      const path = options.path(person);
      const text = htmlText((await run.get(path)).toString('utf8'), options.pick);
      if (text === null) throw new Error(`nothing matches ${options.pick} on ${path}`);
      return { text, document: !options.pick };
    },
  };
}
