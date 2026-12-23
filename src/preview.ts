import { watch } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, sep } from 'node:path';
import { ASSETS, build, PREVIEW, type BuildResult } from './build.ts';
import { loadConfig } from './config.ts';
import type { Progress } from './progress.ts';
import { reload, serve } from './serve.ts';
import { SiteError } from './types.ts';
import { makeUrls } from './urls.ts';

/** Files that editors and the system make next to the real ones. */
const NOISE = /(^|[/\\])(\.DS_Store|\.git|4913|\.#[^/\\]*)$|~$|\.(sw[a-z]|tmp)$/;

export type PreviewOptions = {
  configFile?: string;
  /** Without a port: 4000, or the next one that is free. */
  port?: number;
  progress?: (progress: Progress) => void;
  built?: (result: BuildResult) => void;
  failed?: (error: unknown) => void;
  ready?: (address: string) => void;
};
export type Preview = { address: string; close: () => void };

/**
 * Builds the site in .cache/, shows it, and does that again after every change. After a mistake the last good
 * version stays on the screen. Never touches public/.
 */
export async function preview(siteDir: string, { configFile = 'site.yml', port, progress, built, failed, ready }: PreviewOptions = {}): Promise<Preview> {
  let prefix = '';
  let busy = false;
  let again = false;
  let timer: NodeJS.Timeout | undefined;
  let server: Server | undefined;
  let address = '';

  async function update(): Promise<void> {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    do {
      again = false;
      try {
        const result = await build(siteDir, { configFile, preview: true, ...(progress && { progress }) });
        prefix = makeUrls((await loadConfig(siteDir, configFile)).config.baseUrl).prefix;
        built?.(result);
        if (server) {
          const next = `http://localhost:${(server.address() as AddressInfo).port}${prefix}/`;
          if (next !== address) ready?.((address = next));
          reload(server);
        }
      } catch (error) {
        failed?.(error);
      }
    } while (again);
    busy = false;
  }

  // Watch before the first build, so that no change is missed.
  const changed = (path: string | null) => {
    if (path && NOISE.test(path)) return;
    clearTimeout(timer);
    // Editors write several files at once.
    timer = setTimeout(() => void update(), 150);
  };
  const watchers = [
    watch(siteDir, (_event, file) => {
      if (file === configFile || file === 'content') changed(file);
    }),
    watch(ASSETS, (_event, file) => changed(file)),
  ];
  try {
    watchers.push(watch(join(siteDir, 'content'), { recursive: true }, (_event, file) => changed(file && `content${sep}${file}`)));
  } catch (error) {
    for (const watcher of watchers) watcher.close();
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new SiteError(`There is no folder content/ in ${siteDir}`);
    throw error;
  }
  const close = () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    server?.closeAllConnections();
    server?.close();
  };
  try {
    await update();
    const root = join(siteDir, PREVIEW);
    for (let candidate = port ?? 4000; !server; candidate++) {
      try {
        server = await serve(root, () => prefix, candidate, true);
      } catch (error) {
        if (port !== undefined || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      }
    }
  } catch (error) {
    close();
    throw error;
  }
  address = `http://localhost:${(server.address() as AddressInfo).port}${prefix}/`;
  ready?.(address);
  return { get address() { return address; }, close };
}
