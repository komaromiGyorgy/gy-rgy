import { uncoded } from '../link.ts';
import type { Person } from '../people.ts';
import type { Stop } from '../run.ts';
import { htmlElement } from './html.ts';

export interface LinkOptions {
  path: (person: Person) => string;
  /** The element that holds the link: a tag, #id or .class selector. */
  pick: string;
}

/** Reads a link that is made from the name. Plain letters are right in it, as long as none is lost. */
export function link(title: string, options: LinkOptions): Stop {
  if (!options.pick) throw new Error('link() needs a pick, the element that holds the link');
  return {
    title,
    async read(person, run) {
      const path = options.path(person);
      const found = htmlElement(await run.text(path), options.pick);
      if (!found) throw new Error(`nothing matches ${options.pick} on ${path}`);
      const { text, href } = found;
      // The words on a link are often others, "See the profile". Then its address is what was made from the name.
      return { text: href && !(text && uncoded(href).endsWith(uncoded(text))) ? href : text, link: true };
    },
  };
}
