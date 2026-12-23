import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { serve } from '../src/serve.ts';
import { remove } from './helpers.ts';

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
