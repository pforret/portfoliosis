import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { SiteError, type ImageSet, type Variant } from './types.ts';

export type ImageOptions = { widths: number[]; quality: number };

/** Raise this when the encoding below changes, so that cached files are made again. */
const RECIPE = 1;
const PREVIEW_EDGE = 1200;

/** Long edges to make: never above the source, and no two that are nearly the same size. */
export function longEdges(widths: number[], source: number): number[] {
  const largest = Math.min(Math.max(...widths), source);
  return [...widths.filter((width) => width < largest * 0.9), largest];
}

/**
 * Makes all sizes of one photo, or returns them from the cache.
 * No metadata method (withExif, keepExif, withMetadata) may be used here: by default sharp removes
 * everything, while withExif was seen to keep the embedded thumbnail of the original.
 */
export async function makeImages(source: string, cacheDir: string, options: ImageOptions): Promise<{ images: ImageSet; encoded: boolean }> {
  const input = await readFile(source);
  const key = createHash('sha256').update(JSON.stringify([RECIPE, options.widths, options.quality])).update(input).digest('hex').slice(0, 24);
  const dir = join(cacheDir, key);
  const locate = (set: ImageSet): ImageSet => ({
    ...set,
    variants: set.variants.map((variant) => ({ ...variant, file: join(dir, variant.file) })),
    preview: { ...set.preview, file: join(dir, set.preview.file) },
  });
  try {
    return { images: locate(JSON.parse(await readFile(join(dir, 'images.json'), 'utf8')) as ImageSet), encoded: false };
  } catch {
    // Not cached yet.
  }

  await mkdir(cacheDir, { recursive: true });
  const work = await mkdtemp(join(cacheDir, 'tmp-'));
  try {
    const { autoOrient: size } = await sharp(input).metadata();
    const resized = (edge: number) => sharp(input).autoOrient().resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true });

    const variants: Variant[] = [];
    for (const edge of longEdges(options.widths, Math.max(size.width, size.height))) {
      const file = `${edge}.webp`;
      const { width, height } = await resized(edge).webp({ quality: options.quality, smartSubsample: true }).toFile(join(work, file));
      variants.push({ width, height, longEdge: edge, file });
    }
    const made = await resized(PREVIEW_EDGE).flatten({ background: '#fff' }).jpeg({ quality: 80, mozjpeg: true }).toFile(join(work, 'preview.jpg'));
    const preview = { width: made.width, height: made.height, longEdge: Math.max(made.width, made.height), file: 'preview.jpg' };
    const tiny = await resized(16).webp({ quality: 30 }).toBuffer();
    const set: ImageSet = { variants, preview, placeholder: `data:image/webp;base64,${tiny.toString('base64')}` };
    await writeFile(join(work, 'images.json'), JSON.stringify(set));
    // Another copy of the same photo may have finished first; its result is identical.
    await rename(work, dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
    });
    return { images: locate(set), encoded: true };
  } catch (error) {
    throw new SiteError(`Cannot process ${basename(source)}: ${(error as Error).message}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Runs the work for all items, at most one per CPU at a time. */
export async function pool<T>(items: T[], work: (item: T) => Promise<void>, size = cpus().length): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}
