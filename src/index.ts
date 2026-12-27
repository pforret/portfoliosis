import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isMap, parseDocument, stringify } from 'yaml';
import { readMetadata } from './metadata.ts';
import { findEvents, IMAGE, list, type EventFolder } from './scan.ts';
import { fieldReader, FRONT_MATTER, parseFrontMatter, titleCase, type Fields } from './text.ts';
import { SiteError } from './types.ts';

/** What cleanPhotos() took out of one index.md; with a `problem` nothing was. */
export type Removed = { removed: string[]; cover?: string; problem?: string };
export type Indexed = Removed & { file: string; created: boolean; added: string[] };

/** The site that a folder belongs to: the folder itself or one above it, so that commands also work inside a series. */
export async function findSite(folder: string, configFile = 'site.yml'): Promise<string> {
  for (let dir = resolve(folder); ; dir = dirname(dir)) {
    if ((await stat(join(dir, configFile)).catch(() => undefined))?.isFile()) return dir;
    if (dirname(dir) === dir) throw new SiteError(`No ${configFile} found in ${resolve(folder)}; "portfoliosis init" makes a new site`);
  }
}

/** The series in or below `folder`, or the one that `folder` is inside of. */
export async function chooseSeries(siteDir: string, folder: string, warnings: string[]): Promise<EventFolder[]> {
  const target = resolve(folder);
  const chosen = (await findEvents(siteDir, warnings)).filter(({ dir }) => dir === target || dir.startsWith(target + sep) || target.startsWith(dir + sep));
  if (!chosen.length) throw new SiteError(`No series found in ${target}; put photos in content/<year>/<name-of-series>/`);
  return chosen;
}

/**
 * Makes or completes the index.md of every series in or below `folder`: a line for every photo, ready for captions.
 * Photos that are gone are removed, with their settings; the rest is never changed. With `dryRun` nothing is written, and the results are the same.
 */
export async function indexSeries(siteDir: string, folder = siteDir, dryRun = false): Promise<{ results: Indexed[]; warnings: string[] }> {
  const warnings: string[] = [];
  const results: Indexed[] = [];
  for (const { dir, name } of await chooseSeries(siteDir, folder, warnings)) {
    const files = await list(dir, 'files');
    const photos = files.filter((file) => IMAGE.test(file));
    const index = files.find((file) => file.toLowerCase() === 'index.md');
    if (!photos.length && !index) continue;
    const path = join(dir, index ?? 'index.md');
    const where = relative(siteDir, path);
    if (!index) {
      if (!dryRun) await writeFile(path, await newIndex(dir, name, photos), { flag: 'wx' });
      results.push({ file: where, created: true, added: photos, removed: [] });
      continue;
    }
    const text = await readFile(path, 'utf8');
    const { text: cleaned, ...gone } = cleanPhotos(text, photos, where);
    const { text: updated, added } = addPhotos(cleaned, photos, where);
    if (updated !== text && !dryRun) await writeFile(path, updated);
    results.push({ file: where, created: false, added, ...gone });
  }
  return { results, warnings };
}

async function newIndex(dir: string, name: string, photos: string[], title = titleCase(name)): Promise<string> {
  const metadata = await readMetadata(photos.map((file) => ({ file, source: join(dir, file) })));
  const date = [...metadata.values()].map((meta) => meta.date).filter((value) => value !== undefined).sort()[0]?.slice(0, 10);
  return `---
${stringify({ title }).trimEnd()}
${date ? `date: ${date}` : '# date: 2026-01-31'}
# location:
# country:
# category:
# tags: [one, two]
# description:
# cover: ${basename(photos[0]!).replace(/[\r\n]/g, '')}
# An empty caption uses the description stored in the photo. Also possible: title, alt, featured, hidden.
photos:
${entries(photos, '  ')}---
`;
}

/** Writes the index.md of a series that is being made, with the title as it was typed. */
export async function writeNewIndex(dir: string, title: string): Promise<void> {
  const photos = (await list(dir, 'files')).filter((file) => IMAGE.test(file));
  await writeFile(join(dir, 'index.md'), await newIndex(dir, title, photos, title), { flag: 'wx' });
}

const entries = (photos: string[], indent: string): string =>
  photos.map((file) => `${indent}${stringify({ [file]: null }, { nullStr: '', lineWidth: 0 }).trim()}\n${indent}  caption:\n`).join('');

/** Puts the lines in the text itself, because writing the YAML again would change the layout and comments of the user. */
export function addPhotos(text: string, photos: string[], where: string): { text: string; added: string[] } {
  const { data } = parseFrontMatter(text, where);
  const listed = Object.keys(fieldReader(data, where).map('photos'));
  const has = (names: string[], name: string) => names.some((other) => other.toLowerCase() === name.toLowerCase());
  const added = photos.filter((file) => !has(listed, file));
  if (!added.length) return { text, added };

  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const native = (lines: string) => lines.replaceAll('\n', newline);
  const match = FRONT_MATTER.exec(text);
  let updated: string;
  if (!match) {
    const start = text.startsWith('\uFEFF') ? 1 : 0;
    updated = `${text.slice(0, start)}${native(`---\nphotos:\n${entries(added, '  ')}---\n`)}${text.slice(start)}`;
  } else {
    const start = match[0].indexOf('\n') + 1;
    const yaml = match[1]!;
    const { at, lines } = insertion(yaml, added, where);
    const glue = at > 0 && yaml[at - 1] !== '\n' ? newline : '';
    // Between the last line and the closing --- there must be one line break, also in an empty block.
    const rest = yaml.slice(at) || (text.slice(start + yaml.length).startsWith('---') ? newline : '');
    updated = text.slice(0, start) + yaml.slice(0, at) + glue + native(lines).slice(0, -newline.length) + (rest && !/^\r?\n/.test(rest) ? newline : '') + rest + text.slice(start + yaml.length);
  }

  // Whatever the layout of the file was: only the new photos may differ.
  const before = parseFrontMatter(text, where);
  const wanted = { ...data, photos: { ...(data.photos as Fields | null | undefined), ...Object.fromEntries(added.map((file) => [file, { caption: null }])) } };
  let after: typeof before | undefined;
  try {
    after = parseFrontMatter(updated, where);
  } catch {
    // Reported below.
  }
  if (!after || after.body !== before.body || !isDeepStrictEqual(after.data, wanted)) {
    throw new SiteError(`${where}: could not add photos without changing the rest. Add them by hand under "photos:": ${added.join(', ')}`);
  }
  return { text: updated, added };
}

/** removePhotos(), but what cannot be removed safely is a `problem` and leaves the text as it is, so that other series go on. */
export function cleanPhotos(text: string, photos: string[], where: string): Removed & { text: string } {
  // Invalid YAML is not caught: nothing can be done with such a file.
  const listed = Object.keys(fieldReader(parseFrontMatter(text, where).data, where).map('photos'));
  if (!photos.length) {
    return { text, removed: [], ...(listed.length && { problem: `${where}: not changed, because none of its photos are there. Is a disk or folder missing?` }) };
  }
  try {
    return removePhotos(text, photos, where);
  } catch (error) {
    if (!(error instanceof SiteError)) throw error;
    return { text, removed: [], problem: error.message };
  }
}

/** Cuts photos that are not in `photos` from the text, with their settings, and a cover that is not there. Like addPhotos(), it leaves the rest as it was. */
export function removePhotos(text: string, photos: string[], where: string): { text: string; removed: string[]; cover?: string } {
  const before = parseFrontMatter(text, where);
  const read = fieldReader(before.data, where);
  const listed = read.map('photos');
  const isGone = (name: string) => !photos.some((file) => file.toLowerCase() === name.toLowerCase());
  const removed = Object.keys(listed).filter(isGone);
  const coverName = read.text('cover');
  const cover = coverName && isGone(coverName) ? coverName : undefined;
  const match = FRONT_MATTER.exec(text);
  if (!match || (!removed.length && !cover)) return { text, removed };

  const start = match[0].indexOf('\n') + 1;
  const yaml = match[1]!;
  const { yaml: kept, open } = cutLines(yaml, removed, cover !== undefined, where);
  let rest = text.slice(start + yaml.length);
  // The line break before the closing --- belonged to the last line; when nothing is left it would be an empty line.
  if (open && !kept) rest = rest.replace(/^\r?\n/, '');
  const updated = text.slice(0, start) + (open ? kept.replace(/\r?\n$/, '') : kept) + rest;

  // Whatever the layout of the file was: only these photos and the cover may be gone.
  const wanted: Fields = { ...before.data, photos: Object.fromEntries(Object.entries(listed).filter(([name]) => !removed.includes(name))) };
  if (cover) delete wanted.cover;
  let after: typeof before | undefined;
  try {
    after = parseFrontMatter(updated, where);
  } catch {
    // Reported below.
  }
  // "photos:" without anything below it is read as null.
  if (!after || after.body !== before.body || !isDeepStrictEqual({ ...after.data, photos: after.data.photos ?? {} }, wanted)) {
    const names = [...removed, ...(cover ? [`"cover: ${cover}"`] : [])].join(', ');
    throw new SiteError(`${where}: could not remove deleted photos without changing the rest. Remove them by hand: ${names}`);
  }
  return { text: updated, removed, ...(cover && { cover }) };
}

/** Removes the lines of these photos, and of the cover. `open` tells that the last line went, which had no line break of its own. */
function cutLines(yaml: string, names: string[], cover: boolean, where: string): { yaml: string; open: boolean } {
  const root = parseDocument(yaml).contents;
  const settings = isMap(root) && !root.flow ? root.items : [];
  const photos = settings.find((item) => String(item.key) === 'photos')?.value;
  if (names.length && isMap(photos) && photos.flow) {
    throw new SiteError(`${where}: "photos" is written as { ... }; put every photo on a line of its own, so that deleted ones can be removed: ${names.join(', ')}`);
  }
  const cuts = [
    ...settings.filter((item) => cover && String(item.key) === 'cover'),
    ...(isMap(photos) ? photos.items.filter((item) => names.includes(String(item.key))) : []),
  ].map(({ key, value }) => ({
    from: yaml.lastIndexOf('\n', (key as { range: [number, number, number] }).range[0] - 1) + 1,
    to: lineEnd(yaml, Math.max(rangeEnd(key), rangeEnd(value))),
  }));
  let kept = yaml;
  for (const { from, to } of cuts.sort((a, b) => b.from - a.from)) kept = kept.slice(0, from) + kept.slice(to);
  return { yaml: kept, open: cuts.some(({ to }) => to === yaml.length) && !yaml.endsWith('\n') };
}

/** Where the line of this position ends, after its line break. */
function lineEnd(yaml: string, from: number): number {
  if (from > 0 && yaml[from - 1] === '\n') return from;
  const end = yaml.indexOf('\n', from);
  return end < 0 ? yaml.length : end + 1;
}

const rangeEnd = (node: unknown): number => (node as { range?: [number, number, number] } | null)?.range?.[1] ?? 0;

/** Where new photos go in the YAML: after the last photo, or at the end when there are none. */
function insertion(yaml: string, added: string[], where: string): { at: number; lines: string } {
  const root = parseDocument(yaml).contents;
  const pair = isMap(root) ? root.items.find((item) => String(item.key) === 'photos') : undefined;
  if (!pair) return { at: yaml.length, lines: `photos:\n${entries(added, '  ')}` };
  if (!isMap(pair.value) || !pair.value.items.length) {
    if (isMap(pair.value)) throw new SiteError(`${where}: remove the { } after "photos:", so that photos can be added below it`);
    return { at: lineEnd(yaml, Math.max(rangeEnd(pair.key), rangeEnd(pair.value))), lines: entries(added, '  ') };
  }
  if (pair.value.flow) throw new SiteError(`${where}: "photos" is written as { ... }; put every photo on a line of its own, so that others can be added`);
  const first = (pair.value.items[0]!.key as { range: [number, number, number] }).range[0];
  const indent = yaml.slice(yaml.lastIndexOf('\n', first - 1) + 1, first);
  const last = pair.value.items.at(-1)!;
  return { at: lineEnd(yaml, Math.max(rangeEnd(last.key), rangeEnd(last.value))), lines: entries(added, /^ *$/.test(indent) ? indent : '  ') };
}
