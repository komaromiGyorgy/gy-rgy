// npm run demo: runs gy-rgy on an app that a language model wrote. -- --app opus-1 takes another one.
import { runOn } from './app.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--app');
const [, app = ''] = at < 0 ? ['', 'haiku-1'] : args.splice(at, 2);
try {
  const { code } = await runOn(app, args);
  // Finding broken names is what the demo is for, so only a failed run is a failure.
  process.exitCode = code === 0 || code === 1 ? 0 : 2;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
