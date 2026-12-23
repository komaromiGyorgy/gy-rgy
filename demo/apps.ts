// npm run apps: sends the twelve people through all nine apps, two at a time, and writes what became of their names.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { people } from '../src/people.ts';
import { faults, whole } from '../src/report/text.ts';
import type { Result } from '../src/run.ts';
import { apps, runOn } from './app.ts';

function summary(app: string, results: Result[]) {
  const titles = results[0].stops.map((stop) => stop.title);
  return {
    sha256: createHash('sha256').update(readFileSync(new URL(`apps/${app}/server.mjs`, import.meta.url))).digest('hex'),
    whole: results.filter(whole).length,
    stops: Object.fromEntries(titles.map((title, i) => {
      const found = results.map((result) => ({ name: result.person.name, ...result.stops[i] }));
      return [title, {
        whole: found.filter((stop) => stop.whole).length,
        others: found.filter((stop) => !stop.whole).map(({ name, seen, steps, error }) => ({
          name, seen, fault: error ?? (seen === null ? 'not found' : faults(steps)),
        })),
      }];
    })),
  };
}

const measured: Record<string, ReturnType<typeof summary>> = {};
const waiting = [...apps];
async function work(): Promise<void> {
  for (let app = waiting.shift(); app; app = waiting.shift()) {
    const { out } = await runOn(app, ['--json'], 'pipe');
    const results: Result[] = JSON.parse(out);
    measured[app] = summary(app, results);
    const counts = Object.entries(measured[app].stops).map(([title, stop]) => `${title} ${stop.whole}`).join(', ');
    console.log(`${app}: ${measured[app].whole} of ${people.length} names came out whole (${counts})`);
  }
}
await Promise.all([work(), work()]);

const note = 'The apps of Sonnet and Opus print a badge with a font they find on the machine, so on another one their badges can come out otherwise.';
const sorted = Object.fromEntries(apps.map((app) => [app, measured[app]]));
writeFileSync(new URL('apps/results.json', import.meta.url), `${JSON.stringify({ people: people.length, note, apps: sorted }, null, 2)}\n`);
console.log('wrote demo/apps/results.json');
