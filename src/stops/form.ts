import type { Browser, Response } from 'playwright-core';
import type { Person } from '../people.ts';
import type { RunContext, Stop } from '../run.ts';
import { asDrawn } from './html.ts';

export interface FormOptions {
  path: string;
  /** CSS selector of each field, and what to type into it. */
  fill: Record<string, (person: Person) => string>;
  /** CSS selector of the button. */
  submit: string;
  /** CSS selector of the place that shows the name afterwards. The whole page when left out. */
  read?: string;
}

// One browser for a whole run, closed when it ends.
const browsers = new WeakMap<RunContext, Promise<Browser>>();

async function launch(run: RunContext): Promise<Browser> {
  const open = browsers.get(run);
  if (open) return open;
  const started = import('playwright-core')
    .catch(() => {
      throw new Error('the form stop needs playwright-core: npm install playwright-core, then npx playwright-core install chromium');
    })
    .then(({ chromium }) => chromium.launch());
  browsers.set(run, started);
  run.onEnd(async () => (await started.catch(() => null))?.close());
  return started;
}

export function form(title: string, options: FormOptions): Stop {
  return {
    title,
    async read(person, run) {
      const tab = await (await launch(run)).newPage();
      try {
        tab.setDefaultTimeout(15_000);
        const failed: string[] = [];
        const writes = (response: Response) => response.request().method() !== 'GET';
        tab.on('response', (response) => {
          if (response.status() < 400 || !(writes(response) || response.request().isNavigationRequest())) return;
          failed.push(`HTTP ${response.status()} from ${new URL(response.url()).pathname}`);
        });
        const opened = await tab.goto(new URL(options.path, run.url).href);
        if (opened && !opened.ok()) throw new Error(`HTTP ${opened.status()} from ${new URL(opened.url()).pathname}`);
        for (const [selector, value] of Object.entries(options.fill)) await tab.fill(selector, value(person));
        // The form either loads a new page or is sent by a script.
        const sent = Promise.any([
          tab.waitForEvent('load'),
          tab.waitForResponse((r) => writes(r) && !r.request().isNavigationRequest())
            .then(() => tab.waitForLoadState('networkidle')),
        ]);
        sent.catch(() => {});
        await tab.click(options.submit);
        await sent.catch(() => {
          throw new Error(failed[0] ?? 'the form was not sent');
        });
        if (failed.length) throw new Error(failed[0]);
        if (!options.read) return { text: await tab.innerText('body'), document: true };
        const place = tab.locator(options.read).first();
        await place.waitFor({ state: 'attached' });
        const [text, typed] = await place.evaluate((el): [string, boolean] =>
          ('value' in el ? [String(el.value), true] : [el.textContent ?? '', false]));
        return { text: typed ? text : asDrawn(text, person.name) };
      } finally {
        await tab.close();
      }
    },
  };
}
