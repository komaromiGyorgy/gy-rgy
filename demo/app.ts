// Starts one of the apps in demo/apps on a free port, with a mail folder that is thrown away afterwards.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const folder = join(root, 'demo', 'apps');

export const apps = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().on('error', reject).listen(0, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Runs gy-rgy on an app and stops both. `args` go to `gy-rgy run`. */
export async function runOn(app: string, args: string[], output: 'inherit' | 'pipe' = 'inherit'): Promise<{ code: number; out: string }> {
  if (!apps.includes(app)) throw new Error(`there is no app "${app}". There are ${apps.join(', ')}.`);
  mkdirSync(join(root, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(root, '.tmp', `demo-${process.pid}-`));
  const mail = join(work, 'mail');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  // The app gets the two variables its prompt names, and no other that could change what it does.
  const { PATH, SystemRoot } = process.env;
  const server = spawn(process.execPath, [join(folder, app, 'server.mjs')], {
    cwd: work,
    env: { PATH, SystemRoot, PORT: String(port), MAIL_DIR: mail },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let said = '';
  server.stderr.on('data', (data) => (said += data));
  const stopped = new Promise((resolve) => server.on('close', resolve));
  try {
    for (let tries = 0; !(await fetch(url).then((answer) => answer.ok, () => false)); tries++) {
      if (server.exitCode !== null || tries === 100) throw new Error(`${app} did not start: ${said.trim().split('\n').at(-1)}`);
      await sleep(100);
    }
    return await new Promise((resolve, reject) => {
      const tool = spawn(process.execPath, ['src/cli.ts', 'run', 'demo/gy-rgy.config.js', ...args], {
        cwd: root,
        env: { ...process.env, DEMO_URL: url, DEMO_MAIL: mail },
        stdio: ['ignore', output, 'inherit'],
      });
      let out = '';
      tool.stdout?.setEncoding('utf8').on('data', (data) => (out += data));
      tool.on('error', reject).on('close', (code) => resolve({ code: code ?? 2, out }));
    });
  } finally {
    server.kill('SIGKILL');
    await stopped;
    rmSync(work, { recursive: true, force: true });
  }
}
