import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { drawingFont } from '../src/fonts.ts';
import { makeImages } from '../src/images.ts';
import { POSITIONS, type Config, type Event, type Photo } from '../src/types.ts';
import { loadFont, markFor, overlay, type Mark } from '../src/watermark.ts';
import { addFiles, files, makeSite, remove, SITE, type PhotoSpec } from './helpers.ts';

const FONT = join(import.meta.dirname, 'fixtures/fjalla-one.ttf');
const EVENT = 'content/portfolio/2019/gent';
const mark = (changes: Partial<Mark> = {}): Mark => ({ text: '2019 example.com', position: 'SouthEast', font: 'sans-serif', size: 5, color: '#ffffff', shadow: '#000000', margin: 4, opacity: 100, ...changes });

const dirs: string[] = [];
const site = async (files: Record<string, string | PhotoSpec>) => {
  const dir = await makeSite(files);
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(remove));
});

/** The box around all pixels that differ clearly from the plain colour of the photo. */
async function changed(input: string | Buffer, plain: number) {
  const { data, info: { width, height, channels } } = await sharp(input).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const box = { width, height, left: width, right: 0, top: height, bottom: 0, count: 0, darkest: 255 };
  for (let i = 0; i < width * height; i++) {
    const value = data[i * channels]!;
    box.darkest = Math.min(box.darkest, value);
    if (Math.abs(value - plain) < 40) continue;
    const [x, y] = [i % width, Math.floor(i / width)];
    box.count++;
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x + 1);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y + 1);
  }
  return box;
}
const plainPhoto = (width: number, height: number, colour = '#808080') => sharp({ create: { width, height, channels: 3, background: colour } });
const drawOn = async (width: number, height: number, changes: Partial<Mark> = {}, colour?: string) =>
  plainPhoto(width, height, colour).composite([await overlay(mark(changes), width, height)]).png().toBuffer();

describe('drawing', () => {
  test.each(POSITIONS.flatMap((position) => [[position, 900, 600], [position, 600, 900]] as const))('%s on %ix%i', async (position, width, height) => {
    const box = await changed(await drawOn(width, height, { position }), 128);
    const margin = 36;
    expect(box.count).toBeGreaterThan(100);
    expect(Math.min(box.left, box.top, width - box.right, height - box.bottom)).toBeGreaterThanOrEqual(margin);
    // The soft edge of the shadow is not counted, so the text may start a few pixels further.
    const near = margin + 12;
    const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
    if (position.endsWith('West')) expect(box.left).toBeLessThan(near);
    else if (position.endsWith('East')) expect(width - box.right).toBeLessThan(near);
    else expect(Math.abs(x - width / 2)).toBeLessThan(10);
    if (position.startsWith('North')) expect(box.top).toBeLessThan(near);
    else if (position.startsWith('South')) expect(height - box.bottom).toBeLessThan(near);
    else expect(Math.abs(y - height / 2)).toBeLessThan(10);
  });

  test('a text that is too long shrinks, and always fits', async () => {
    for (const [width, height] of [[100, 60], [60, 100], [400, 20], [10, 10]] as const) {
      const { input, left, top } = await overlay(mark({ text: 'a very long text '.repeat(11), size: 20 }), width, height);
      const size = await sharp(input).metadata();
      expect(Math.min(left, top)).toBeGreaterThanOrEqual(0);
      expect(left + size.width).toBeLessThanOrEqual(width);
      expect(top + size.height).toBeLessThanOrEqual(height);
    }
  });

  test('is a percentage of the photo, but at least 12px', async () => {
    const width = async (edge: number, size: number) => sharp((await overlay(mark({ size }), edge, edge)).input).metadata().then((info) => info.width);
    expect((await width(1600, 4)) / (await width(800, 4))).toBeCloseTo(2, 0);
    expect(await width(400, 1)).toBe(await width(400, 3));
  });

  test('white on white is readable by its shadow, which can be turned off', async () => {
    expect((await changed(await drawOn(900, 600, {}, '#ffffff'), 255)).darkest).toBeLessThan(150);
    expect((await changed(await drawOn(900, 600, { shadow: undefined }, '#ffffff'), 255)).darkest).toBe(255);
  });

  test('special characters are drawn as they are', async () => {
    const width = async (text: string) => sharp((await overlay(mark({ text }), 900, 600)).input).metadata().then((info) => info.width);
    expect(await width('a & b < c')).toBeGreaterThan(await width('a b c'));
  });

  test('uses the font file', async () => {
    const width = async (font: string) => sharp((await overlay(mark({ font }), 900, 600)).input).metadata().then((info) => info.width);
    await loadFont('Fjalla One', FONT);
    // This one is much narrower than the usual fonts. At the same time, as in a build that uses all threads.
    const [narrow, usual] = await Promise.all([Promise.all(Array.from({ length: 40 }, () => width('Fjalla One'))), Promise.all(Array.from({ length: 40 }, () => width('sans-serif')))]);
    expect(new Set(narrow).size).toBe(1);
    expect(narrow[0]).toBeLessThan(Math.min(...usual) * 0.9);
  });

  test('italic is drawn in the font of the system too', async () => {
    const draw = async (italic?: true) => (await overlay(mark({ italic }), 900, 600)).input;
    expect((await draw(true)).equals(await draw())).toBe(false);
  });

  test('a missing font or character is an error, never another font', async () => {
    await loadFont('Fjalla One', FONT);
    await expect(overlay(mark({ font: 'Fjalla One', italic: true }), 900, 600)).rejects.toThrow(/"Fjalla One italic" is not loaded/);
    await expect(overlay(mark({ font: 'Nunito' }), 900, 600)).rejects.toThrow(/"Nunito" is not loaded/);
    await expect(overlay(mark({ font: 'Fjalla One', text: '2019 漢' }), 900, 600)).rejects.toThrow(/has no "漢"/);
  });
});

test('the text has the year of the photo, or of the event, and the author', () => {
  const config = { author: 'Ann & Bo', theme: { font: { text: 'Nunito' } }, watermark: { ...mark({ text: '{year} {author}' }), font: undefined } } as unknown as Config;
  const event = { year: '2019' } as Event;
  const of = (changes: object) => markFor(config, event, { meta: { keywords: [], ...changes } } as unknown as Photo);
  expect(of({ date: '2018-12-31T23:59' })).toMatchObject({ text: '2018 Ann & Bo', font: 'Nunito' });
  expect(of({})?.text).toBe('2019 Ann & Bo');
  // Also for a site with the default fonts: its published photos must not change.
  expect(markFor({ ...config, theme: { font: {} } } as unknown as Config, event, { meta: {} } as Photo)?.font).toBe('sans-serif');
  expect(markFor({ ...config, theme: { font: { text: '/own.woff2' } } } as Config, event, { meta: {} } as Photo)?.font).toBe('sans-serif');
  expect(markFor(config, event, { meta: {}, unmarked: true } as Photo)).toBeUndefined();
});

describe('the font for drawing', () => {
  const google = (calls: string[]) => (async (input: string, init: RequestInit) => {
    calls.push(input);
    expect(JSON.stringify(init.headers)).not.toMatch(/mozilla/i);
    if (input.includes('No+Such') || input.includes('Fjalla+One:ital')) return new Response('', { status: 400 });
    return new Response(input.includes('googleapis') ? "@font-face { src: url(https://fonts.gstatic.com/s/x.ttf) format('truetype'); }" : 'font');
  }) as unknown as typeof fetch;

  test('is downloaded once', async () => {
    const dir = await site({});
    const calls: string[] = [];
    const file = await drawingFont('Fjalla One', join(dir, '.cache'), false, google(calls));
    expect(await readFile(file, 'utf8')).toBe('font');
    expect(await drawingFont('Fjalla One', join(dir, '.cache'), false, google(calls))).toBe(file);
    expect(calls).toEqual(['https://fonts.googleapis.com/css2?family=Fjalla+One', 'https://fonts.gstatic.com/s/x.ttf']);
  });

  test('the italic has its own file, and a font without one is explained', async () => {
    const dir = await site({});
    const calls: string[] = [];
    const normal = await drawingFont('Nunito', join(dir, '.cache'), false, google(calls));
    expect(await drawingFont('Nunito', join(dir, '.cache'), true, google(calls))).not.toBe(normal);
    expect(calls[2]).toBe('https://fonts.googleapis.com/css2?family=Nunito:ital@1');
    await expect(drawingFont('Fjalla One', join(dir, '.cache'), true, google([]))).rejects.toThrow(/no italic of the font "Fjalla One"/);
  });

  test('a wrong name and no internet are explained', async () => {
    const dir = await site({});
    await expect(drawingFont('No Such Font', join(dir, '.cache'), false, google([]))).rejects.toThrow(/no font "No Such Font"/);
    const offline = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    await expect(drawingFont('Nunito', join(dir, '.cache'), false, offline)).rejects.toThrow(/needs internet access once/);
  });
});

describe('a site', () => {
  const WATERMARK = 'watermark: { text: "{year} example.com", font: Fjalla One, size: 8 }\n';
  const images = async (dir: string) => {
    const found = (await files(join(dir, 'public'))).filter((file) => /img\/.*\.(webp|jpg)$/.test(file));
    return new Map(await Promise.all(found.map(async (file) => [file, await readFile(join(dir, 'public', file))] as const)));
  };
  let grey: Buffer;
  beforeAll(async () => {
    grey = await plainPhoto(300, 200).greyscale().jpeg().toBuffer();
  });
  const withFont = async (spec: Record<string, string | PhotoSpec>) => {
    const dir = await site(spec);
    await mkdir(join(dir, '.cache/fonts'), { recursive: true });
    await copyFile(FONT, join(dir, '.cache/fonts/fjalla-one.ttf'));
    return dir;
  };

  test('marks every published size and the preview, and never the originals', async () => {
    const dir = await withFont({ [`${EVENT}/a.jpg`]: { width: 1000, height: 600, tags: { Artist: 'Someone' } } });
    const original = await readFile(join(dir, EVENT, 'a.jpg'));
    await build(dir);
    const before = await images(dir);
    await addFiles(dir, { 'site.yml': SITE + WATERMARK });
    expect((await build(dir)).encoded).toBe(1);
    const after = await images(dir);
    expect([...after.keys()]).toEqual([...before.keys()]);
    expect(after.size).toBe(4);
    for (const [file, data] of after) {
      expect(data.equals(before.get(file)!), file).toBe(false);
      expect((await changed(data, 0x8a)).count, file).toBeGreaterThan(20);
      const { exif, xmp, iptc, icc } = await sharp(data).metadata();
      expect({ exif, xmp, iptc, icc }, file).toEqual({});
    }
    expect((await readFile(join(dir, EVENT, 'a.jpg'))).equals(original)).toBe(true);
    expect((await build(dir)).encoded).toBe(0);
    await addFiles(dir, { 'site.yml': SITE + WATERMARK.replace('size: 8', 'size: 8, color: red') });
    expect((await build(dir)).encoded).toBe(1);
  });

  test('italic makes the photos again, and back to normal does not', async () => {
    const dir = await withFont({ 'site.yml': SITE + WATERMARK, [`${EVENT}/a.jpg`]: {} });
    // The same letters will do: this is about the caches.
    await copyFile(FONT, join(dir, '.cache/fonts/fjalla-one.italic.ttf'));
    expect((await build(dir)).encoded).toBe(1);
    const italic = SITE + WATERMARK.replace('size: 8', 'size: 8, italic: on');
    await addFiles(dir, { 'site.yml': italic });
    expect((await build(dir)).encoded).toBe(1);
    expect((await build(dir)).encoded).toBe(0);
    await addFiles(dir, { 'site.yml': italic.replace('italic: on', 'italic: off') });
    await build(dir);
    const marked = await images(dir);
    await addFiles(dir, { 'site.yml': SITE + WATERMARK });
    expect((await build(dir)).encoded).toBe(0);
    expect(await images(dir)).toEqual(marked);
  });

  test('a photo on its side has the text upright, in the right corner', async () => {
    const dir = await withFont({ 'site.yml': SITE + WATERMARK, [`${EVENT}/a.jpg`]: { width: 900, height: 600, colour: '#808080', tags: { 'Orientation#': 6 } } });
    await build(dir);
    const [, large] = [...(await images(dir))].find(([file]) => file.endsWith('-400.webp'))!;
    const box = await changed(large, 128);
    expect([box.width, box.height]).toEqual([267, 400]);
    expect(box.top).toBeGreaterThan(300);
    expect(box.right - box.left).toBeGreaterThan(2 * (box.bottom - box.top));
  });

  test('works on greyscale and transparent photos', async () => {
    const dir = await site({});
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(dir, 'grey.jpg'), grey);
    await sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(join(dir, 'clear.png'));
    for (const file of ['grey.jpg', 'clear.png']) {
      const { images: made } = await makeImages(join(dir, file), join(dir, '.cache'), { widths: [300], quality: 80 }, mark({ color: '#ff0000' }));
      const { data, info } = await sharp(made.variants[0]!.file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let red = 0;
      for (let i = 0; i < data.length; i += info.channels) if (data[i]! > 180 && data[i + 1]! < 90) red++;
      expect(red, file).toBeGreaterThan(20);
    }
  });

  test('without a watermark, or with one turned off, the cache of an existing site stays valid', async () => {
    const dir = await withFont({
      'site.yml': SITE + WATERMARK,
      [`${EVENT}/index.md`]: '---\nphotos: { a.jpg: { watermark: false } }\n---\n',
      [`${EVENT}/a.jpg`]: {},
      [`${EVENT}/b.jpg`]: { colour: '#224466' },
    });
    await build(dir);
    // This is the recipe of version 0.3.0; a change makes every existing site encode all its photos again.
    const key = (data: Buffer) => createHash('sha256').update('[1,[100,200,400],80]').update(data).digest('hex').slice(0, 24);
    const cached = await readdir(join(dir, '.cache'));
    expect(cached).toContain(key(await readFile(join(dir, EVENT, 'a.jpg'))));
    expect(cached).not.toContain(key(await readFile(join(dir, EVENT, 'b.jpg'))));
    await addFiles(dir, { 'site.yml': SITE });
    expect((await build(dir)).encoded).toBe(1);
  });
});
