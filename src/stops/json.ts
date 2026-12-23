import type { Person } from '../people.ts';
import type { Stop } from '../run.ts';

export interface JsonOptions {
  path: (person: Person) => string;
  /** Takes the name out of the answer. Without it, `name` or every string in the answer is read. */
  pick?: (data: any, person: Person) => string;
}

function strings(data: unknown): string[] {
  if (typeof data === 'string') return [data];
  return data && typeof data === 'object' ? Object.values(data).flatMap(strings) : [];
}

export function json(title: string, options: JsonOptions): Stop {
  return {
    title,
    async read(person, run) {
      const path = options.path(person);
      const body = (await run.get(path)).toString('utf8');
      let data: any;
      try {
        data = JSON.parse(body);
      } catch {
        throw new Error(`the answer from ${path} is not JSON`);
      }
      const value = options.pick ? options.pick(data, person) : data?.name;
      if (!options.pick && typeof value !== 'string') return { text: strings(data).join('\n'), document: true };
      return { text: value == null ? '' : String(value) };
    },
  };
}
