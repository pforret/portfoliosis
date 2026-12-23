import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { preview } from '../src/preview.ts';
import { serve } from '../src/serve.ts';
import { files, makeSite, remove, SITE } from './helpers.ts';

test('only with live do pages get the script that reloads them, and never the files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portfoliosis-serve-'));
  const page = '<!doctype html><p>Hi</p>';
  await writeFile(join(dir, 'index.html'), page);
  await writeFile(join(dir, 'a.css'), 'p {}');
  const [plain, live] = [await serve(dir, '', 0), await serve(dir, '', 0, true)];
  const get = (server: typeof plain, path: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
  try {
    expect(await (await get(plain, '/')).text()).toBe(page);
    expect((await get(plain, '/__live')).status).toBe(404);
    expect(await (await get(live, '/')).text()).toMatch(/<p>Hi<\/p><script>.*EventSource/);
    expect(await (await get(live, '/a.css')).text()).toBe('p {}');
    const events = await get(live, '/__live');
    expect(events.headers.get('content-type')).toBe('text/event-stream');
    await events.body!.cancel();
    expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe(page);
  } finally {
    for (const server of [plain, live]) {
      server.closeAllConnections();
      server.close();
    }
    await remove(dir);
  }
});

test('the preview follows changes, keeps the last good version, and leaves public/ alone', async () => {
  const dir = await makeSite({ 'site.yml': 'title: [', 'content/2026/x/a.jpg': {} });
  const log: string[] = [];
  const until = (text: string) => expect.poll(() => log.join('\n'), { timeout: 10_000 }).toContain(text);
  // Starts with a mistake, and waits.
  const { close, ...shown } = await preview(dir, { port: 0, built: () => log.push('built'), failed: (error) => log.push((error as Error).message), ready: (address) => log.push(address) });
  try {
    expect(log[0]).toContain('invalid YAML');
    const root = shown.address;
    expect(await (await fetch(root)).text()).toContain('EventSource');
    const messages = (await fetch(new URL('/__live', root))).body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await messages.read()).value).toBe(':\n\n');

    await writeFile(join(dir, 'site.yml'), SITE.replace('Test', 'First'));
    expect((await messages.read()).value).toBe('data: reload\n\n');
    expect(await (await fetch(root)).text()).toContain('<title>First</title>');

    await writeFile(join(dir, 'content/2026/x/index.md'), '---\ncover: gone.jpg\n---\n');
    await until('cover "gone.jpg"');
    expect((await fetch(new URL('/2026/x/', root))).status).toBe(200);
    await writeFile(join(dir, 'content/2026/x/index.md'), '---\ntitle: Better\n---\n');
    expect((await messages.read()).value).toBe('data: reload\n\n');
    expect(await (await fetch(new URL('/2026/x/', root))).text()).toContain('<h1>Better</h1>');
    expect((await files(dir)).filter((file) => file.startsWith('public'))).toEqual([]);
  } finally {
    close();
    await remove(dir);
  }
});
