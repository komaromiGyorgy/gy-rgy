// Starts the demo app on a free port, runs gy-rgy against it, and stops it.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './server.ts';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
mkdirSync('.tmp', { recursive: true });
const mailFolder = mkdtempSync(join('.tmp', 'demo-'));
const demo = await start(mailFolder);
try {
  const args = ['src/cli.ts', 'run', 'demo/gy-rgy.config.js', ...process.argv.slice(2)];
  const env = { ...process.env, DEMO_URL: demo.url, DEMO_MAIL: mailFolder };
  const code = await new Promise((resolve) => spawn(process.execPath, args, { env, stdio: 'inherit' }).on('close', resolve));
  // Finding broken names is what the demo is for, so only a failed run is a failure.
  process.exitCode = code === 0 || code === 1 ? 0 : 2;
} finally {
  await demo.close();
  rmSync(mailFolder, { recursive: true, force: true });
}
