import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { build, readSite, type BuildOptions, type BuildResult } from './build.ts';
import { chooseSeries, cleanPhotos, type Removed } from './index.ts';
import { REPORT } from './report.ts';
import { IMAGE, list } from './scan.ts';

/** What happened to one index.md; with a `problem` it stays as it is. */
export type Cleaned = Removed & { file: string };
export type FixOptions = Pick<BuildOptions, 'configFile' | 'out' | 'progress'> & {
  /** Only the index.md files of the series in this folder are cleaned; photos are made for the whole site. */
  folder?: string;
  /** Called before the build starts, so that this is known too when the build stops on a mistake. */
  cleaned?: (results: Cleaned[]) => void;
};

/** Removes deleted photos from the index.md files, and builds the site with all photos made again. */
export async function fix(siteDir: string, { folder = siteDir, cleaned, ...options }: FixOptions = {}): Promise<BuildResult> {
  const { results, texts } = await clean(siteDir, folder);
  for (const [path, text] of texts) await writeFile(path, text);
  cleaned?.(results);
  const result = await build(siteDir, { ...options, fresh: true });
  // It has small copies of the photos in it, also of the deleted ones.
  await rm(join(siteDir, REPORT), { force: true });
  return result;
}

/** What fix() would do, without writing anything; `photos` are the ones that would be made again. */
export async function planFix(siteDir: string, { folder = siteDir, cleaned, configFile, out }: Omit<FixOptions, 'progress'> = {}): Promise<{ photos: string[]; warnings: string[] }> {
  const { results, texts } = await clean(siteDir, folder);
  cleaned?.(results);
  const { site, photos } = await readSite(siteDir, { ...(configFile && { configFile }), ...(out && { out }) }, texts);
  return { photos: photos.map(({ photo }) => relative(siteDir, photo.source)), warnings: site.warnings };
}

/** The new text of every index.md that has to change, by path. Writes nothing. */
async function clean(siteDir: string, folder: string): Promise<{ results: Cleaned[]; texts: Map<string, string> }> {
  const results: Cleaned[] = [];
  const texts = new Map<string, string>();
  // The build gives the same warnings about folders.
  for (const { dir } of await chooseSeries(siteDir, folder, [])) {
    const files = await list(dir, 'files');
    const index = files.find((file) => file.toLowerCase() === 'index.md');
    if (!index) continue;
    const photos = files.filter((file) => IMAGE.test(file));
    const path = join(dir, index);
    const file = relative(siteDir, path);
    const text = await readFile(path, 'utf8');
    // Invalid YAML stops the build too; here it does so before anything is written.
    const { text: updated, ...gone } = cleanPhotos(text, photos, file);
    if (updated !== text) texts.set(path, updated);
    results.push({ file, ...gone });
  }
  return { results, texts };
}
