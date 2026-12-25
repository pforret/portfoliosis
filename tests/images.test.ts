import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExifTool } from 'exiftool-vendored';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { longEdges, makeImages } from '../src/images.ts';
import { addFiles, files, makeSite, photo, remove } from './helpers.ts';

const EVENT = 'content/portfolio/2019/gent';

test('sizes: never above the source and no near-duplicates', () => {
  expect(longEdges([400, 800, 1600, 2400], 6000)).toEqual([400, 800, 1600, 2400]);
  expect(longEdges([400, 800, 1600, 2400], 2000)).toEqual([400, 800, 1600, 2000]);
  expect(longEdges([400, 800, 1600, 2400], 1620)).toEqual([400, 800, 1620]);
  expect(longEdges([400, 800, 1600, 2400], 300)).toEqual([300]);
});

describe('published images', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await makeSite({
      'site.yml': 'title: Test\nbaseUrl: https://photos.example.com/\n',
      // Lying on its side: 3000x2000 with orientation 6 must come out as 1600x2400.
      [`${EVENT}/large.jpg`]: { width: 3000, height: 2000, tags: { 'Orientation#': 6, SerialNumber: '12345', LensSerialNumber: '678', Artist: 'Someone' } },
      [`${EVENT}/small.jpg`]: { width: 500, height: 300, tags: { SerialNumber: '12345' } },
    });
    const thumb = join(dir, 'thumb.jpg');
    await photo({ width: 160, height: 120 }).toFile(thumb);
    await new ExifToolRun().use((tool) => tool.write(join(dir, EVENT, 'large.jpg'), {}, { writeArgs: ['-overwrite_original', `-ThumbnailImage<=${thumb}`] }));
    await build(dir);
  });
  afterAll(() => remove(dir));

  test('the fixture really has private data, so that the next test means something', async () => {
    const tags = await new ExifToolRun().use((tool) => tool.read(join(dir, EVENT, 'large.jpg')));
    expect(tags).toMatchObject({ Orientation: 6 });
    expect(String(tags.SerialNumber)).toBe('12345');
    expect(tags.ThumbnailImage).toBeDefined();
  });

  test('have no serial number, thumbnail or other metadata', async () => {
    const images = (await files(join(dir, 'public'))).filter((file) => /\.(webp|jpe?g|png|tiff?)$/.test(file));
    expect(images).toHaveLength(4 + 1 + 2 + 1 + 1); // the last one is the contact sheet
    await new ExifToolRun().use(async (tool) => {
      for (const file of images) {
        const path = join(dir, 'public', file);
        const tags = Object.keys(await tool.read(path));
        expect(tags.filter((tag) => /serial|thumbnail|artist|^model$|^make$/i.test(tag)), file).toEqual([]);
        const { exif, xmp, iptc, icc } = await sharp(path).metadata();
        expect({ exif, xmp, iptc, icc }, file).toEqual({});
      }
    });
  });

  test('are upright, at most 2400px, and never larger than the source', async () => {
    const sizes = async (id: string) => {
      const found = (await files(join(dir, 'public'))).filter((file) => file.includes(`/img/${id}`) && file.endsWith('.webp'));
      return Promise.all(found.map(async (file) => sharp(join(dir, 'public', file)).metadata().then(({ width, height }) => `${width}x${height}`)));
    };
    const { photoId } = await import('../src/scan.ts');
    expect((await sizes(photoId('large.jpg'))).sort()).toEqual(['1067x1600', '1600x2400', '267x400', '533x800'].sort());
    expect((await sizes(photoId('small.jpg'))).sort()).toEqual(['400x240', '500x300']);
  });

  test('do not include the originals', async () => {
    const output = await files(join(dir, 'public'));
    expect(output.filter((file) => /large|small|\.md$/.test(file))).toEqual([]);
    const original = await readFile(join(dir, EVENT, 'small.jpg'));
    for (const file of output) expect((await readFile(join(dir, 'public', file))).equals(original), file).toBe(false);
  });
});

describe('cache', () => {
  test('a second build encodes nothing; a changed photo is the only one made again', async () => {
    const dir = await makeSite({ [`${EVENT}/a.jpg`]: {}, [`${EVENT}/b.jpg`]: { colour: '#224466' }, [`${EVENT}/c.jpg`]: { colour: '#446622' } });
    try {
      expect((await build(dir)).encoded).toBe(3);
      expect((await build(dir)).encoded).toBe(0);
      await addFiles(dir, { [`${EVENT}/b.jpg`]: { colour: '#ffffff' } });
      expect((await build(dir)).encoded).toBe(1);
      await addFiles(dir, { 'site.yml': 'title: Test\nbaseUrl: https://photos.example.com/\nimages: { widths: [100], quality: 50 }\n' });
      expect((await build(dir)).encoded).toBe(3);
    } finally {
      await remove(dir);
    }
  });

  test('a broken photo is named and leaves nothing half-finished behind', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'portfoliosis-'));
    try {
      await addFiles(dir, { 'broken.jpg': 'this is not a photo' });
      await expect(makeImages(join(dir, 'broken.jpg'), join(dir, '.cache'), { widths: [100], quality: 80 })).rejects.toThrow(/Cannot process broken\.jpg/);
      expect(await files(join(dir, '.cache'))).toEqual([]);
    } finally {
      await remove(dir);
    }
  });
});

/** Runs something with ExifTool (numbers unformatted) and always stops the process. */
class ExifToolRun {
  async use<T>(work: (tool: ExifTool) => Promise<T>): Promise<T> {
    const tool = new ExifTool({ maxProcs: 1 });
    try {
      return await work(tool);
    } finally {
      await tool.end();
    }
  }
}
