import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { pool } from './images.ts';
import { chooseSeries } from './index.ts';
import type { Progress } from './progress.ts';
import { IMAGE, list } from './scan.ts';
import { fieldReader, parseFrontMatter, type Fields } from './text.ts';

/**
 * Chosen with 233 real photos. They belong to exactly the numbers that measure() gives: after a change there,
 * choose them again. Sharpness is an order more than a verdict, so soft photos that are fine are named too.
 */
const LIMITS = {
  /** Between the darkest and the lightest 1%, of 255. */
  range: 125,
  /** The lightest 1%, of 255. */
  light: 100,
};

/** How bad a photo must be: sharpness below this (lower is blurrier), or more than this part of it pure white. */
export const LEVELS = {
  worst: { sharpness: 1.5, white: 0.2 },
  medium: { sharpness: 1.8, white: 0.15 },
  mild: { sharpness: 2, white: 0.1 },
};
export type Level = keyof typeof LEVELS;

/** Raise this when measure() changes, so that all photos are measured again. */
const VERSION = 1;
const CACHE = 'check.json';
/** After so many new photos the cache is saved, so that Ctrl+C does not lose everything. */
const SAVE_EVERY = 50;
/** Long edge at which photos are measured, and the size of the parts in which edges are looked for. */
const EDGE = 1200;
const WINDOW = 16;

/** `sharpness` is how steep the clearest edges are; `light` is the lightest 1%. */
export type Measured = { sharpness: number; range: number; light: number; white: number };
type Cached = Measured & { size: number; changed: number };
export type Checked = { file: string; reasons: string[]; values: Measured };

/**
 * Measures the photos in or below `folder`, also those of drafts, and gives the ones that may be better removed.
 * Only .cache/ is written.
 */
export async function checkPhotos(siteDir: string, folder = siteDir, progress?: (progress: Progress) => void, level: Level = 'medium'): Promise<{ results: Checked[]; checked: number; measured: number; warnings: string[] }> {
  const warnings: string[] = [];
  const series: string[][] = [];
  const present = new Set<string>();
  for (const { dir } of await chooseSeries(siteDir, folder, warnings)) {
    const { photos, chosen } = await readSeries(siteDir, dir);
    for (const file of photos) present.add(file);
    series.push(chosen);
  }

  const cacheDir = join(siteDir, '.cache');
  const cache = await readCache(cacheDir);
  const target = resolve(folder);
  const before = cache.size;
  for (const file of cache.keys()) {
    if (!present.has(file) && resolve(siteDir, file).startsWith(target + sep)) cache.delete(file);
  }

  const files = series.flat();
  const total = files.length;
  const removed = cache.size !== before;
  let done = 0;
  let measured = 0;
  let saving = Promise.resolve();
  const save = () => (saving = saving.then(() => writeCache(cacheDir, cache)));
  progress?.({ step: 'photos', done, total, made: measured, measure: true });
  await pool(files, async (file) => {
    const source = join(siteDir, file);
    const { size, mtimeMs: changed } = await stat(source);
    const known = cache.get(file);
    if (known?.size !== size || known.changed !== changed) {
      cache.delete(file);
      try {
        cache.set(file, { size, changed, ...(await measure(source)) });
        if (++measured % SAVE_EVERY === 0) await save();
      } catch (error) {
        warnings.push(`${file}: cannot be measured: ${(error as Error).message}`);
      }
    }
    done++;
    progress?.({ step: 'photos', done, total, made: measured, file, measure: true });
  });
  if (measured || removed) await save();

  const results = series.flatMap((chosen) =>
    chosen
      .map((file) => ({ file, values: cache.get(file) }))
      .filter((photo): photo is { file: string; values: Cached } => photo.values !== undefined)
      .map(({ file, values: { sharpness, range, light, white } }) => ({ file, values: { sharpness, range, light, white } }))
      .map(({ file, values }) => ({ file, reasons: reasons(values, level), values, blur: isBlurry(values, level) ? values.sharpness : Infinity }))
      .filter((photo) => photo.reasons.length)
      // Blurriest first, then the others in their own order.
      .sort((a, b) => (a.blur === b.blur ? 0 : a.blur - b.blur))
      .map(({ file, reasons, values }) => ({ file, reasons, values })),
  );
  return { results, checked: files.filter((file) => cache.has(file)).length, measured, warnings };
}

/** All photos of a series, and those that must be checked: not the hidden ones, or those with `check: false`. */
async function readSeries(siteDir: string, dir: string): Promise<{ photos: string[]; chosen: string[] }> {
  const files = await list(dir, 'files');
  const path = (file: string) => relative(siteDir, join(dir, file)).split(sep).join('/');
  const names = files.filter((file) => IMAGE.test(file));
  const index = files.find((file) => file.toLowerCase() === 'index.md');
  const where = path(index ?? 'index.md');
  const read = fieldReader(index ? parseFrontMatter(await readFile(join(dir, index), 'utf8'), where).data : {}, where);
  const settings = new Map(Object.entries(read.map('photos')).map(([name, value]) => [name.toLowerCase(), (value ?? {}) as Fields]));
  const wanted = read.flag('check', true);
  const chosen = names.filter((file) => {
    const photo = fieldReader(settings.get(file.toLowerCase()) ?? {}, `${where}: photo "${file}"`);
    return photo.flag('check', wanted) && !photo.flag('hidden');
  });
  return { photos: names.map(path), chosen: chosen.map(path) };
}

const isDark = ({ light }: Measured) => light < LIMITS.light;
const isFlat = (values: Measured) => !isDark(values) && values.range < LIMITS.range;
/** Edges of a dark or flat photo are always weak, so there they say nothing about blur. */
const isBlurry = (values: Measured, level: Level) => !isDark(values) && !isFlat(values) && values.sharpness < LEVELS[level].sharpness;

/** Names follow "because it's"; `limit` says when it applies; `worst` is lowest for the clearest case. */
export const REASONS: { name: string; limit: (level: Level) => string; applies: (values: Measured, level: Level) => boolean; worst: (values: Measured) => number }[] = [
  { name: 'too blurry', limit: (level) => `sharpness below ${LEVELS[level].sharpness}`, applies: isBlurry, worst: ({ sharpness }) => sharpness },
  { name: 'too flat', limit: () => `range below ${LIMITS.range}`, applies: isFlat, worst: ({ range }) => range },
  { name: 'too dark', limit: () => `lightest below ${LIMITS.light}`, applies: isDark, worst: ({ light }) => light },
  { name: 'overexposed', limit: (level) => `white above ${LEVELS[level].white * 100}%`, applies: ({ white }, level) => white > LEVELS[level].white, worst: ({ white }) => -white },
];

/** Why a photo may be better removed; empty when it is fine. */
export const reasons = (values: Measured, level: Level = 'medium'): string[] => REASONS.filter(({ applies }) => applies(values, level)).map(({ name }) => name);

/** Values by the path of the photo in the site, not reasons, so that other limits need no new measuring. */
async function readCache(cacheDir: string): Promise<Map<string, Cached>> {
  try {
    const data = JSON.parse(await readFile(join(cacheDir, CACHE), 'utf8')) as { version: number; photos: Record<string, Cached> };
    return new Map(data.version === VERSION ? Object.entries(data.photos) : []);
  } catch {
    // Not there yet, or damaged: measure again.
    return new Map();
  }
}

async function writeCache(cacheDir: string, cache: Map<string, Cached>): Promise<void> {
  await mkdir(cacheDir, { recursive: true });
  const work = join(cacheDir, `${CACHE}.new`);
  await writeFile(work, JSON.stringify({ version: VERSION, photos: Object.fromEntries(cache) }));
  await rename(work, join(cacheDir, CACHE));
}

export async function measure(source: string | Buffer): Promise<Measured> {
  const { data: rgb, info: { width, height } } = await sharp(source).autoOrient().resize({ width: EDGE, height: EDGE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const total = width * height;
  const grey = Buffer.alloc(total);
  const counts = new Uint32Array(256);
  let white = 0;
  for (let i = 0; i < total; i++) {
    const [r, g, b] = [rgb[3 * i]!, rgb[3 * i + 1]!, rgb[3 * i + 2]!];
    grey[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    counts[grey[i]!]!++;
    if (Math.min(r, g, b) >= 253) white++;
  }
  // Grain is finer than this blur, so it does not count as detail.
  const smooth = await sharp(grey, { raw: { width, height, channels: 1 } }).blur(1.6).extractChannel(0).raw().toBuffer();
  const light = rank(counts, total, 0.99);
  return { sharpness: sharpness(smooth, width, height), range: light - rank(counts, total, 0.01), light, white: white / total };
}

/** How steep the clearest edges are, both as they are and compared with the contrast around them. */
function sharpness(pixels: Buffer, width: number, height: number): number {
  const steps: number[] = [];
  const slopes: number[] = [];
  const values = new Uint32Array(256);
  const changes = new Uint32Array(1024);
  const size = WINDOW * WINDOW;
  for (let top = 1; top + WINDOW < height; top += WINDOW) {
    for (let left = 1; left + WINDOW < width; left += WINDOW) {
      values.fill(0);
      changes.fill(0);
      for (let y = top; y < top + WINDOW; y++) {
        for (let i = y * width + left; i < y * width + left + WINDOW; i++) {
          values[pixels[i]!]!++;
          changes[Math.round(2 * Math.hypot(pixels[i + 1]! - pixels[i - 1]!, pixels[i + width]! - pixels[i - width]!))]!++;
        }
      }
      const step = rank(changes, size, 0.97) / 4;
      const contrast = rank(values, size, 0.97) - rank(values, size, 0.03);
      steps.push(step);
      if (contrast >= 40) slopes.push(step / contrast);
    }
  }
  return Math.sqrt(at(steps, 0.95) * at(slopes, 0.9));
}

/** The value below which this part of the counted pixels lies. */
function rank(counts: Uint32Array, total: number, part: number): number {
  let seen = 0;
  return counts.findIndex((count) => (seen += count) > part * total);
}
const at = (list: number[], part: number): number => list.sort((a, b) => a - b)[Math.floor(list.length * part)] ?? 0;
