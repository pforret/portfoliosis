/**
 * `npm run demo [-- <site-folder>]`: builds and serves a site, by default example/, and does both again after
 * every change to the code or the site.
 * Each time in new processes, because Node keeps the code it has loaded. The open page then reloads itself.
 * Uses its own output folder, so that a rebuild does not disturb other builds of the same site.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { watch } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const OUT = 'dist-demo';
/** Made by a build or by the system, so not a reason for a new one. */
const IGNORE = /^(dist(-[^/\\]*)?|\.cache)([/\\]|$)|\.DS_Store$|~$|\.sw[a-z]$/;

const run = (...args: string[]): ChildProcess => spawn(process.execPath, [join(ROOT, 'src/cli.ts'), ...args], { stdio: 'inherit' });
const [first, ...others] = process.argv.slice(2);
const given = first !== undefined && !first.startsWith('-');
const site = given ? resolve(first) : join(ROOT, 'example');
const extra = given ? others : process.argv.slice(2);

let server: ChildProcess | undefined;
let timer: NodeJS.Timeout | undefined;
let busy = false;
let again = false;

async function stopServer(): Promise<void> {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const stopped = once(server, 'exit');
  server.kill();
  await stopped;
}

/** After a mistake the last good version stays on the screen. */
async function update(): Promise<void> {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  do {
    again = false;
    const [code] = await once(run('build', site, '--out', OUT), 'exit');
    if (again) continue;
    if (code !== 0) {
      console.error('The build failed; waiting for the next change.');
      continue;
    }
    await stopServer();
    server = run('serve', site, '--out', OUT, '--live', ...extra);
  } while (again);
  busy = false;
}

for (const folder of [join(ROOT, 'src'), join(ROOT, 'assets'), site]) {
  watch(folder, { recursive: true }, (_event, file) => {
    if (file && IGNORE.test(file)) return;
    clearTimeout(timer);
    // Editors and git write several files at once.
    timer = setTimeout(() => {
      console.log(`\nChanged: ${join(folder, file ?? '')}`);
      void update();
    }, 150);
  });
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => process.exit());
process.on('exit', () => server?.kill());

await update();
