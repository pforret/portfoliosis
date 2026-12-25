import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { arrange, choose, SHEET } from '../src/sheet.ts';
import type { Event, Photo } from '../src/types.ts';
import { photoId } from '../src/scan.ts';
import { addFiles, files, makeSite, read, remove, SITE } from './helpers.ts';

const [LANDSCAPE, PORTRAIT] = [3 / 2, 2 / 3];

describe('the places of the photos', () => {
  test.each([
    ['two landscapes', [LANDSCAPE, LANDSCAPE]],
    ['two portraits', [PORTRAIT, PORTRAIT]],
    ['five landscapes', Array(5).fill(LANDSCAPE)],
    ['a mix', [LANDSCAPE, PORTRAIT, 1, PORTRAIT, LANDSCAPE, 16 / 9, LANDSCAPE]],
    ['a panorama', [3, LANDSCAPE, LANDSCAPE]],
  ])('%s: whole, inside the sheet, without overlap', (_, ratios: number[]) => {
    const { boxes } = arrange(ratios)!;
    expect(boxes).toHaveLength(ratios.length);
    boxes.forEach((box, i) => {
      // Rounded to whole pixels, so not exactly the same shape.
      expect(Math.abs(box.width - ratios[i]! * box.height)).toBeLessThan(1 + ratios[i]!);
      expect(Math.min(box.left, box.top, SHEET.width - box.left - box.width, SHEET.height - box.top - box.height)).toBeGreaterThanOrEqual(7);
      for (const other of boxes.slice(i + 1)) {
        const apart = Math.max(other.left - box.left - box.width, box.left - other.left - other.width, other.top - box.top - box.height, box.top - other.top - other.height);
        expect(apart).toBeGreaterThanOrEqual(7);
      }
    });
  });

  test('fill the sheet well for usual photos', () => {
    expect(arrange(Array(5).fill(LANDSCAPE))!.filled).toBeGreaterThan(0.9);
  });

  test('a photo that would be too small is refused', () => {
    expect(arrange([20, LANDSCAPE])).toBeUndefined();
  });
});

describe('the choice of photos', () => {
  const event = (name: string, total: number, cover = 0) => {
    const photos = Array.from({ length: total }, (_, i) => ({ id: `${name}${i}` }) as Photo);
    return { photos, cover: photos[cover] } as Event;
  };
  const ids = (events: Event[], wanted: number) => choose(events, wanted).map(({ id }) => id);

  test('of one series: the cover first, and others from all of it', () => {
    expect(ids([event('a', 101, 50)], 5)).toEqual(['a50', 'a12', 'a37', 'a63', 'a88']);
    expect(ids([event('a', 3, 1)], 9)).toEqual(['a1', 'a0', 'a2']);
  });

  test('of several series: the covers, and more only when these are too few', () => {
    expect(ids([event('a', 9, 1), event('b', 9), event('c', 9)], 2)).toEqual(['a1', 'b0']);
    expect(ids([event('a', 1), event('b', 9), event('c', 2)], 6)).toEqual(['a0', 'b0', 'b3', 'b7', 'c0', 'c1']);
  });
});

describe('a site', () => {
  const dirs: string[] = [];
  const site = async (spec: Parameters<typeof makeSite>[0]) => {
    const dir = await makeSite(spec);
    dirs.push(dir);
    return dir;
  };
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(remove));
  });
  const EVENT = 'portfolio/2019/gent';
  const image = async (dir: string, file: string) => {
    const page = await read(dir, file);
    const [url, width, height] = ['og:image', 'og:image:width', 'og:image:height'].map((name) => new RegExp(`<meta property="${name}" content="([^"]+)">`).exec(page)?.[1]);
    return { file: url!.replace('https://photos.example.com/', ''), width: Number(width), height: Number(height) };
  };
  const SPEC = {
    [`content/${EVENT}/a.jpg`]: { colour: '#ff0000' },
    [`content/${EVENT}/b.jpg`]: { colour: '#00ff00', width: 200, height: 300 },
    [`content/${EVENT}/c.jpg`]: { colour: '#0000ff', tags: { Artist: 'Someone' } },
    'content/portfolio/2018/alone/d.jpg': { colour: '#ffffff' },
  };

  test('has a sheet for every page with several photos', async () => {
    const dir = await site(SPEC);
    await build(dir);
    for (const page of ['index.html', 'portfolio/index.html', 'portfolio/2019/index.html', `${EVENT}/index.html`]) {
      const { file, ...size } = await image(dir, page);
      expect(file, page).toMatch(/^assets\/social-[0-9a-f]{8}\.jpg$/);
      expect(size).toEqual({ width: 1200, height: 630 });
      const { format, width, height, exif, xmp, iptc, icc } = await sharp(join(dir, 'public', file)).metadata();
      expect({ format, width, height, exif, xmp, iptc, icc }, page).toEqual({ format: 'jpeg', width: 1200, height: 630 });
    }
    expect((await image(dir, `${EVENT}/index.html`)).file).toBe((await image(dir, 'portfolio/2019/index.html')).file);
    // One photo: as it is.
    for (const page of ['portfolio/2018/alone/index.html', 'portfolio/2018/index.html', `${EVENT}/${photoId('a.jpg')}.html`]) expect((await image(dir, page)).file, page).toMatch(/-preview\.jpg$/);
  });

  test('shows all chosen photos on the background of the site', async () => {
    const dir = await site({ ...SPEC, 'site.yml': `${SITE}theme: { colors: { background: "#808080" } }\n` });
    await build(dir);
    const { data } = await sharp(join(dir, 'public', (await image(dir, `${EVENT}/index.html`)).file)).raw().toBuffer({ resolveWithObject: true });
    const share = (...colour: number[]) => {
      let count = 0;
      for (let i = 0; i < data.length; i += 3) if (colour.every((value, channel) => Math.abs(data[i + channel]! - value) < 40)) count++;
      return count / (data.length / 3);
    };
    for (const colour of [[255, 0, 0], [0, 255, 0], [0, 0, 255]]) expect(share(...colour), String(colour)).toBeGreaterThan(0.05);
    expect(share(128, 128, 128)).toBeGreaterThan(0.01);
    expect([...data.subarray(0, 3)].every((value) => Math.abs(value - 128) < 10)).toBe(true);
  });

  test('uses the featured photos on the home page', async () => {
    const dir = await site({ ...SPEC, [`content/${EVENT}/index.md`]: '---\nphotos: { b.jpg: { featured: true }, c.jpg: { featured: true } }\n---\n' });
    await build(dir);
    const { data } = await sharp(join(dir, 'public', (await image(dir, 'index.html')).file)).raw().toBuffer({ resolveWithObject: true });
    let red = 0;
    for (let i = 0; i < data.length; i += 3) if (data[i]! > 200) red++;
    expect(red).toBe(0);
  });

  test('keeps sheets in the cache, and gives changed ones a new address', async () => {
    const dir = await site(SPEC);
    await build(dir);
    const before = (await image(dir, 'index.html')).file;
    const cached = await files(join(dir, '.cache'));
    await build(dir);
    expect(await files(join(dir, '.cache'))).toEqual(cached);
    // A build that makes all photos again does so with a damaged sheet too.
    const sheet = join(dir, '.cache', cached.find((file) => file.startsWith('sheet-'))!);
    const good = await readFile(sheet);
    await writeFile(sheet, 'damaged');
    await build(dir, { fresh: true });
    expect((await readFile(sheet)).equals(good)).toBe(true);
    // sharp cannot read oklch(); the build must not stop on it.
    for (const colour of ['#333333', 'oklch(30% 0.1 200)']) {
      await addFiles(dir, { 'site.yml': `${SITE}theme: { scheme: light, colors: { background: "${colour}" } }\n` });
      expect((await build(dir)).encoded).toBe(0);
      expect((await image(dir, 'index.html')).file).not.toBe(before);
      expect((await files(join(dir, 'public/assets'))).filter((file) => file.startsWith('social-'))).not.toContain(before.replace('assets/', ''));
    }
  });
});
