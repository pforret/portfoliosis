import { createHash } from 'node:crypto';
import { access, mkdtemp, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import sharp from 'sharp';
import { pool } from './images.ts';
import { featuredPhotos, newestFirst } from './render/format.ts';
import type { Event, Photo, Scheme, Site } from './types.ts';
import { paths } from './urls.ts';

/** The shape that Facebook, LinkedIn and X show without cutting anything off. */
export const SHEET = { width: 1200, height: 630 };
/** Raise this when the drawing below changes, so that cached sheets are made again. */
const RECIPE = 1;
const MOST = 9;
const GAP = 8;
/** In pixels; smaller photos say nothing in a timeline. */
const MIN_SIDE = 120;
/** The part of the sheet that must be photo; with fewer photos it is often more. */
const FILLED = 0.9;

export type Box = { left: number; top: number; width: number; height: number };
/** `hash` follows the content, for use in the file name. */
export type Sheet = { file: string; hash: string };

/** All ways to cut a list of this length in consecutive groups, as the sizes of those groups. */
function splits(length: number): number[][] {
  if (!length) return [[]];
  return Array.from({ length }, (_, i) => i + 1).flatMap((first) => splits(length - first).map((rest) => [first, ...rest]));
}

/** Rows that are all equally wide, as large as fits in the middle of the area. */
function rows(ratios: number[], sizes: number[], width: number, height: number): Box[] {
  let start = 0;
  const lines = sizes.map((size) => ratios.slice(start, (start += size)));
  const total = (line: number[]) => line.reduce((sum, ratio) => sum + ratio, 0);
  const gaps = GAP * (lines.length - 1);
  // The height of a row is (width - its gaps) / total(row); this is the width for which all rows fit exactly.
  const fitting = (height - gaps + lines.reduce((sum, line) => sum + (GAP * (line.length - 1)) / total(line), 0)) / lines.reduce((sum, line) => sum + 1 / total(line), 0);
  const used = Math.min(width, fitting);
  const heights = lines.map((line) => (used - GAP * (line.length - 1)) / total(line));
  let top = (height - gaps - total(heights)) / 2;
  return lines.flatMap((line, i) => {
    let left = (width - used) / 2;
    const boxes = line.map((ratio) => {
      const box = { left, top, width: ratio * heights[i]!, height: heights[i]! };
      left += box.width + GAP;
      return box;
    });
    top += heights[i]! + GAP;
    return boxes;
  });
}

const turn = ({ left, top, width, height }: Box): Box => ({ left: top, top: left, width: height, height: width });

/** The place of each photo (given as width / height), whole and in this order, in the rows or columns that fill most of the sheet. */
export function arrange(ratios: number[]): { boxes: Box[]; filled: number } | undefined {
  const [width, height] = [SHEET.width - 2 * GAP, SHEET.height - 2 * GAP];
  let best: { boxes: Box[]; filled: number } | undefined;
  for (const sizes of splits(ratios.length)) {
    for (const boxes of [rows(ratios, sizes, width, height), rows(ratios.map((ratio) => 1 / ratio), sizes, height, width).map(turn)]) {
      if (boxes.some((box) => Math.min(box.width, box.height) < MIN_SIDE)) continue;
      const filled = boxes.reduce((sum, box) => sum + box.width * box.height, 0) / (width * height);
      if (filled > (best?.filled ?? 0)) best = { boxes, filled };
    }
  }
  return best && {
    filled: best.filled,
    boxes: best.boxes.map((box) => {
      const [left, top] = [Math.round(box.left + GAP), Math.round(box.top + GAP)];
      return { left, top, width: Math.round(box.left + GAP + box.width) - left, height: Math.round(box.top + GAP + box.height) - top };
    }),
  };
}

/** The cover, and others at equal distances, because photos taken one after the other look the same. */
function spread({ cover, photos }: Event, wanted: number): Photo[] {
  const others = photos.filter((photo) => photo !== cover);
  const total = Math.min(wanted - 1, others.length);
  return [cover, ...Array.from({ length: total }, (_, i) => others[Math.floor(((i + 0.5) * others.length) / total)]!)];
}

/** The cover of each series; when these are too few, also other photos of them. */
export function choose(events: Event[], wanted: number): Photo[] {
  const chosen = events.slice(0, wanted);
  const share = chosen.map(() => 1);
  for (let left = wanted - chosen.length, before = -1; left > 0 && left !== before; ) {
    before = left;
    chosen.forEach(({ photos }, i) => {
      if (!left || share[i]! >= photos.length) return;
      share[i]!++;
      left--;
    });
  }
  return chosen.flatMap((event, i) => spread(event, share[i]!));
}

const largest = (photo: Photo) => photo.images!.variants.at(-1)!;

/** As many photos as fill the sheet well, or else the number that fills it best; undefined when there are not two. */
function compose(pick: (wanted: number) => Photo[]): { photos: Photo[]; boxes: Box[] } | undefined {
  let best: { photos: Photo[]; boxes: Box[]; filled: number } | undefined;
  for (let wanted = MOST; wanted > 1; wanted--) {
    const photos = pick(wanted);
    if (photos.length < wanted) continue;
    const made = arrange(photos.map((photo) => largest(photo).width / largest(photo).height));
    if (made && made.filled > (best?.filled ?? 0)) best = { photos, ...made };
    if (best && best.filled >= FILLED) break;
  }
  return best;
}

/** What sharp cannot read, such as oklch(), is replaced by the usual background of the scheme. */
function usable(background: string, scheme: Scheme): string {
  try {
    sharp({ create: { width: 1, height: 1, channels: 3, background } });
    return background;
  } catch {
    return scheme === 'dark' ? '#101010' : '#fbfbfa';
  }
}

/** Makes the sheet, or returns it from the cache. It uses the published photos: with their watermark, and without metadata. */
async function makeSheet(photos: Photo[], boxes: Box[], cacheDir: string, background: string): Promise<Sheet> {
  const tiles = photos.map((photo, i) => {
    const { variants } = photo.images!;
    return { ...boxes[i]!, file: (variants.find(({ width }) => width >= boxes[i]!.width) ?? largest(photo)).file };
  });
  // The folder of a cached photo is named after its content and settings.
  const recipe = ['sheet', RECIPE, background, tiles.map(({ file, ...box }) => [basename(dirname(file)), basename(file), box])];
  const key = createHash('sha256').update(JSON.stringify(recipe)).digest('hex').slice(0, 24);
  // Another name than the folders of photos; clearImages() removes both.
  const dir = join(cacheDir, `sheet-${key}`);
  const sheet = { file: join(dir, 'sheet.jpg'), hash: key.slice(0, 8) };
  if (await access(sheet.file).then(() => true, () => false)) return sheet;
  const work = await mkdtemp(join(cacheDir, 'tmp-'));
  try {
    const layers = await Promise.all(tiles.map(async ({ file, left, top, width, height }) => ({ left, top, input: await sharp(file).resize({ width, height, fit: 'fill' }).png().toBuffer() })));
    await sharp({ create: { ...SHEET, channels: 3, background } }).composite(layers).jpeg({ quality: 80, mozjpeg: true }).toFile(join(work, 'sheet.jpg'));
    // Another page with the same photos may have finished first; its result is identical.
    await rename(work, dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
    });
    return sheet;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** The pages that show several photos, with a way to choose some of them. */
function pagesOf(site: Site): [path: string, pick: (wanted: number) => Photo[]][] {
  const of = (path: string, events: Event[]): [string, (wanted: number) => Photo[]] => [path, (wanted) => choose(events, wanted)];
  const newest = newestFirst(site);
  const featured = featuredPhotos(site).map(({ photo }) => photo);
  return [
    featured.length > 1 ? [paths.home, (wanted) => featured.slice(0, wanted)] : of(paths.home, newest),
    ...site.sections.flatMap((section) => [
      of(paths.section(section), section.years.flatMap(({ events }) => events)),
      ...section.years.flatMap(({ year, events }) => [of(paths.year(section.slug, year), events), ...events.map((event) => of(paths.event(event), [event]))]),
    ]),
    ...site.inventory.flatMap(({ kind, groups }) => {
      const listed = new Set(groups.flatMap(({ events }) => events));
      return [of(paths.inventory(kind), newest.filter((event) => listed.has(event))), ...groups.map((group) => of(paths.group(group), group.events))];
    }),
    ...(site.gear ? [of(paths.gear, newest)] : []),
  ];
}

/** The sheets by the path of their page; pages without one show a single photo. */
export async function makeSheets(site: Site, cacheDir: string, background: string): Promise<Map<string, Sheet>> {
  const colour = usable(background, site.config.theme.scheme);
  const sheets = new Map<string, Sheet>();
  await pool(pagesOf(site), async ([path, pick]) => {
    const composed = compose(pick);
    if (composed) sheets.set(path, await makeSheet(composed.photos, composed.boxes, cacheDir, colour));
  });
  return sheets;
}
