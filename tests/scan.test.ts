import { afterEach, describe, expect, test } from 'vitest';
import { dateFromFilename, localDate, photoMeta } from '../src/metadata.ts';
import { photoId, scanContent, scanPages } from '../src/scan.ts';
import { slugify, titleCase } from '../src/text.ts';
import { addFiles, makeSite, remove, type PhotoSpec } from './helpers.ts';

const EVENT = 'content/portfolio/2019/chocolate-marathon-brussels';
const dirs: string[] = [];
const site = async (files: Record<string, string | PhotoSpec>) => {
  const dir = await makeSite(files);
  dirs.push(dir);
  return dir;
};
const scan = async (dir: string) => {
  const warnings: string[] = [];
  const sections = await scanContent(dir, warnings);
  return { sections, warnings, event: sections[0]?.years[0]?.events[0] };
};
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(remove));
});

describe('photo ids', () => {
  test('the recipe never changes: published links depend on it', () => {
    expect(photoId('TP.20170430.0013.0827.jpg')).toBe('a4wwx');
    expect(photoId('mstf_chicho_2017.jpg')).toBe('jr9w7');
  });

  test('depend on the name only, not on the extension or capitals', () => {
    expect(photoId('Photo.JPG')).toBe(photoId('photo.tif'));
    expect(photoId('photo1.jpg')).not.toBe(photoId('photo2.jpg'));
    expect(photoId('photo.jpg')).toMatch(/^[0-9a-hjkmnp-tv-z]{5}$/);
  });

  test('stay the same when photos are added, removed, reordered or exported again', async () => {
    const dir = await site({ [`${EVENT}/a.jpg`]: {}, [`${EVENT}/b.jpg`]: {}, [`${EVENT}/c.jpg`]: {} });
    const before = new Map((await scan(dir)).event!.photos.map((photo) => [photo.file, photo.id]));
    await remove(`${dir}/${EVENT}/a.jpg`);
    await addFiles(dir, { [`${EVENT}/0.jpg`]: {}, [`${EVENT}/c.jpg`]: { width: 250, colour: '#123456', tags: { DateTimeOriginal: '2001:01:01 10:00:00' } } });
    const after = new Map((await scan(dir)).event!.photos.map((photo) => [photo.file, photo.id]));
    expect([...after.keys()]).toEqual(['c.jpg', '0.jpg', 'b.jpg']);
    expect(after.get('b.jpg')).toBe(before.get('b.jpg'));
    expect(after.get('c.jpg')).toBe(before.get('c.jpg'));
  });

  test('a clash is an error that names both files, and "id:" solves it', async () => {
    const dir = await site({ [`${EVENT}/a.jpg`]: {}, [`${EVENT}/a.webp`]: {} });
    await expect(scan(dir)).rejects.toThrow(/"a\.jpg" and "a\.webp".*id:/);
    await addFiles(dir, { [`${EVENT}/index.md`]: '---\nphotos:\n  a.webp: { id: other }\n---\n' });
    expect((await scan(dir)).event!.photos.map((photo) => photo.id)).toEqual([photoId('a.jpg'), 'other']);
  });

  test('"index" is refused, it would replace the event page', async () => {
    const dir = await site({ [`${EVENT}/a.jpg`]: {}, [`${EVENT}/index.md`]: '---\nphotos:\n  a.jpg: { id: index }\n---\n' });
    await expect(scan(dir)).rejects.toThrow(/id "index"/);
  });
});

describe('dates', () => {
  test.each([
    ['TP.20170430.0013.0827.jpg', '2017-04-30T00:13'],
    ['TP.20180430.003319.6794.jpg', '2018-04-30T00:33:19'],
    ['BOSQ.20190311.125408.E01.jpg', '2019-03-11T12:54:08'],
    ['IMG_20190315_221005.jpg', '2019-03-15T22:10:05'],
    ['2019-03-15 dance.jpg', '2019-03-15'],
    ['TP.20190315.9999.0001.jpg', '2019-03-15'],
    ['mstf_chicho_2017.jpg', undefined],
    ['TP.20191399.0013.jpg', undefined],
    ['162466585704.jpg', undefined],
    ['20190230.jpg', undefined],
  ])('%s → %s', (file, date) => expect(dateFromFilename(file)).toBe(date));

  test('invalid camera dates are ignored', () => {
    expect(localDate('0000:00:00 00:00:00')).toBeUndefined();
    expect(localDate('2017:05:01 00:38:44')).toBe('2017-05-01T00:38:44');
  });

  test('index.md wins over EXIF, EXIF over the filename', async () => {
    const tags = { DateTimeOriginal: '2019:03:16 00:38:00' };
    const { event } = await scan(await site({
      [`${EVENT}/TP.20190310.2200.0001.jpg`]: { tags },
      [`${EVENT}/TP.20190311.2200.0002.jpg`]: { tags },
      [`${EVENT}/TP.20190312.2200.0003.jpg`]: {},
      [`${EVENT}/index.md`]: '---\nphotos:\n  TP.20190310.2200.0001.jpg: { date: 2019-03-20 }\n---\n',
    }));
    expect(event!.photos.map((photo) => photo.meta.date)).toEqual(['2019-03-12T22:00', '2019-03-16T00:38:00', '2019-03-20']);
    expect(event).toMatchObject({ date: '2019-03-12T22:00', exactDate: true });
  });

  test('an event without any date only knows its year', async () => {
    const { event } = await scan(await site({ [`${EVENT}/a.jpg`]: {} }));
    expect(event).toMatchObject({ date: '2019-01-01', exactDate: false });
  });
});

describe('events', () => {
  test('without index.md: title from the folder, first photo as cover', async () => {
    const { event, warnings } = await scan(await site({ [`${EVENT}/b.jpg`]: {}, [`${EVENT}/a.jpg`]: {} }));
    expect(event).toMatchObject({ slug: 'chocolate-marathon-brussels', year: '2019', section: 'portfolio', title: 'Chocolate Marathon Brussels', body: '' });
    expect(event!.cover.file).toBe('a.jpg');
    expect(warnings).toEqual([]);
  });

  test('with every index.md field', async () => {
    const { event, warnings } = await scan(await site({
      [`${EVENT}/a.jpg`]: { tags: { DateTimeOriginal: '2019:03:17 10:00:00', Title: 'From EXIF', Description: 'EXIF caption' } },
      [`${EVENT}/b.jpg`]: { tags: { DateTimeOriginal: '2019:03:16 10:00:00' } },
      [`${EVENT}/c.jpg`]: {},
      [`${EVENT}/index.md`]: `---
title: Choco
date: 2019-03-15
location: Brussels
description: Short text
cover: B.jpg
sort: name
draft: false
photos:
  a.jpg: { title: Own title, alt: Two dancers, id: first }
  c.jpg: { hidden: true }
---
Hello *there*.
`,
    }));
    expect(event).toMatchObject({ title: 'Choco', date: '2019-03-15', location: 'Brussels', description: 'Short text', body: 'Hello *there*.' });
    expect(event!.photos.map((photo) => photo.file)).toEqual(['a.jpg', 'b.jpg']);
    expect(event!.cover.file).toBe('b.jpg');
    expect(event!.photos[0]).toMatchObject({ id: 'first', alt: 'Two dancers', meta: { title: 'Own title', caption: 'EXIF caption' } });
    expect(warnings).toEqual([]);
  });

  test('protected is true, false or a text, and nothing that only looks like it', async () => {
    const value = async (text: string) => (await scan(await site({ [`${EVENT}/a.jpg`]: {}, [`${EVENT}/index.md`]: `---\nprotected: ${text}\n---\n` }))).event!.protected;
    expect(await Promise.all(['true', 'false', '', 'v2', '3'].map(value))).toEqual([true, undefined, undefined, 'v2', '3']);
    for (const wrong of ['no', 'yes', 'off', '[a]']) await expect(value(wrong)).rejects.toThrow('"protected" must be true, false or a short text such as v2');
  });

  test('drafts, odd folders and wrong names are reported or left out', async () => {
    const { sections, warnings } = await scan(await site({
      [`${EVENT}/a.jpg`]: {},
      [`${EVENT}/index.md`]: '---\ntitel: x\nphotos:\n  gone.jpg: { caption: x }\n---\n',
      'content/portfolio/2019/secret/a.jpg': {},
      'content/portfolio/2019/secret/index.md': '---\ndraft: true\n---\n',
      'content/portfolio/later/x/a.jpg': {},
      'content/portfolio/2019/empty/index.md': '',
    }));
    expect(sections[0]!.years.flatMap((year) => year.events.map((event) => event.slug))).toEqual(['chocolate-marathon-brussels']);
    expect(warnings.join('\n')).toMatch(/unknown setting "titel"/);
    expect(warnings.join('\n')).toMatch(/"gone\.jpg" does not exist/);
    expect(warnings.join('\n')).toMatch(/later: skipped/);
    expect(warnings.join('\n')).toMatch(/empty: no photos/);
  });

  test.each([
    ['date: someday', /date "someday"/],
    ['cover: x.jpg', /cover "x\.jpg"/],
    ['sort: random', /"sort" must be date or name/],
    ['title: [a', /invalid YAML/],
  ])('a mistake in index.md is explained: %s', async (line, message) => {
    await expect(scan(await site({ [`${EVENT}/a.jpg`]: {}, [`${EVENT}/index.md`]: `---\n${line}\n---\n` }))).rejects.toThrow(message);
  });

  test('featured photos are marked in index.md; a hidden one is not shown at all', async () => {
    const dir = await site({
      [`${EVENT}/a.jpg`]: {}, [`${EVENT}/b.jpg`]: {}, [`${EVENT}/c.jpg`]: {}, [`${EVENT}/d.jpg`]: {},
      [`${EVENT}/index.md`]: '---\nphotos:\n  a.jpg: { featured: true }\n  b.jpg: { featured: false }\n  d.jpg: { featured: true, hidden: true }\n---\n',
    });
    const { event, warnings } = await scan(dir);
    expect(event!.photos.map((photo) => [photo.file, photo.featured])).toEqual([['a.jpg', true], ['b.jpg', undefined], ['c.jpg', undefined]]);
    expect(warnings).toEqual([]);
    await addFiles(dir, { [`${EVENT}/index.md`]: '---\nphotos:\n  a.jpg: { featured: yes-please }\n---\n' });
    await expect(scan(dir)).rejects.toThrow(/index\.md: photo "a\.jpg": "featured" must be true or false/);
  });

  test('two folders or pages with the same URL are an error', async () => {
    const dir = await site({ [`${EVENT}/a.jpg`]: {}, 'content/portfolio/2019/Chocolate marathon Brussels/a.jpg': {} });
    await expect(scan(dir)).rejects.toThrow(/same URL/);
    const other = await site({ [`${EVENT}/a.jpg`]: {}, 'content/portfolio.md': 'x' });
    await expect(scanPages(other, (await scan(other)).sections, [])).rejects.toThrow(/same URL/);
  });
});

test('a title shared by several photos is not a photo title, unless index.md says so', async () => {
  const shared = { tags: { ObjectName: 'Choco 2019' } };
  const { event } = await scan(await site({
    [`${EVENT}/a.jpg`]: shared,
    [`${EVENT}/b.jpg`]: shared,
    [`${EVENT}/c.jpg`]: { tags: { ObjectName: 'The orchestra' } },
    [`${EVENT}/index.md`]: '---\nphotos:\n  b.jpg: { title: Choco 2019 }\n---\n',
  }));
  expect(event!.photos.map((photo) => photo.meta.title)).toEqual([undefined, 'Choco 2019', 'The orchestra']);
});

describe('text', () => {
  test.each([
    ['2018 example.com', undefined],
    ['2017 www.example.com - www.facebook.comexample', undefined],
    ['© 2018 https://example.com/me', undefined],
    ['Dancers at example.com', 'Dancers at example.com'],
    ['2018', '2018'],
    ['Late night. Last tango.', 'Late night. Last tango.'],
  ])('a credit line is not a caption: %s', (text, caption) => expect(photoMeta({ 'Caption-Abstract': text }, 'a.jpg').caption).toBe(caption));

  test('slugs and titles', () => {
    expect(slugify('Poreč – Été d’Øresund!')).toBe('porec-ete-doresund');
    expect(titleCase('été_in-porec')).toBe('Été In Porec');
  });

  test('camera values are cleaned up', () => {
    expect(photoMeta({ Model: 'X100T', LensModel: '----', FocalLength: '50.0 mm', FNumber: 1.8, ExposureTime: '1/60', ISO: 5000, Keywords: ['tango', 'tango', 2017], ImageDescription: 'OLYMPUS DIGITAL CAMERA' }, 'a.jpg'))
      .toEqual({ camera: 'X100T', focalLength: '50 mm', aperture: 'f/1.8', shutter: '1/60 s', iso: '5000', keywords: ['tango', '2017'] });
    expect(photoMeta({ FNumber: 0, FocalLength: '0.0 mm', ISO: 0, Keywords: 'one' }, 'a.jpg')).toEqual({ keywords: ['one'] });
  });
});

test('the watermark can be off for an event or a photo, and the photo wins', async () => {
  const unmarked = async (text: string) => {
    const dir = await site({ [`${EVENT}/index.md`]: `---\n${text}\n---\n`, [`${EVENT}/a.jpg`]: {}, [`${EVENT}/b.jpg`]: {} });
    const { event, warnings } = await scan(dir);
    expect(warnings).toEqual([]);
    return event!.photos.filter((photo) => photo.unmarked).map((photo) => photo.file);
  };
  expect(await unmarked('title: x')).toEqual([]);
  expect(await unmarked('watermark: false')).toEqual(['a.jpg', 'b.jpg']);
  expect(await unmarked('photos: { a.jpg: { watermark: false } }')).toEqual(['a.jpg']);
  expect(await unmarked('watermark: false\nphotos: { a.jpg: { watermark: true } }')).toEqual(['b.jpg']);
});

const AR = { name: 'Argentina', code: 'ar' };
test.each([
  ['location: Buenos Aires\ncountry: Argentina', 'Buenos Aires', AR],
  ['country: Argentina', undefined, AR],
  ['country: AR', undefined, AR],
  ['location: Buenos Aires\ncountry:', 'Buenos Aires', undefined],
  ['location: Buenos Aires, argentina\ncountry: Argentina', 'Buenos Aires', AR],
  ['location: Chamonix, France', 'Chamonix', { name: 'France', code: 'fr' }],
  ['location: Studio 3, Soho, UK', 'Studio 3, Soho', { name: 'UK', code: 'gb' }],
  // A state is not a country, and one with the name of a country needs "country:".
  ['location: Los Angeles, CA', 'Los Angeles, CA', undefined],
  ['location: Brooklyn, New York', 'Brooklyn, New York', undefined],
  ['location: Atlanta, Georgia', 'Atlanta', { name: 'Georgia', code: 'ge' }],
  ['location: Atlanta, Georgia\ncountry: USA', 'Atlanta, Georgia', { name: 'USA', code: 'us' }],
  ['location: Luxembourg\ncountry: Luxembourg', undefined, { name: 'Luxembourg', code: 'lu' }],
  ['location: Luxembourg', 'Luxembourg', undefined],
  ['location: ", France"', ', France', undefined],
])('the place of an event: %j', async (settings, location, country) => {
  const { event, warnings } = await scan(await site({ 'content/2011/milonga/a.jpg': {}, 'content/2011/milonga/index.md': `---\n${settings}\n---\n` }));
  expect([event!.location, event!.country]).toEqual([location, country]);
  expect(warnings).toEqual([]);
});

test('a country that is not known stays, without a flag and with a warning', async () => {
  const { event, warnings } = await scan(await site({ 'content/2011/milonga/a.jpg': {}, 'content/2011/milonga/index.md': '---\nlocation: Hobbiton, Middle Earth\ncountry: Middle earth\n---\n' }));
  expect([event!.location, event!.country]).toEqual(['Hobbiton', { name: 'Middle earth' }]);
  expect(warnings).toEqual([expect.stringMatching(/2011\/milonga\/index\.md: the country "Middle earth" is not known/)]);
});

test.each([
  ['tags: [milonga, Black and White, 2024]', ['milonga', 'Black and White', '2024']],
  ['tags: milonga,  night ,', ['milonga', 'night']],
  ['tags:\n  - night\n  - #x\n  - Night', ['Night']],
  ['tags: 2024', ['2024']],
  ['tags: #milonga', []],
  ['title: x', []],
])('the tags of an event: %j', async (settings, tags) => {
  const { event, warnings } = await scan(await site({ 'content/2011/milonga/a.jpg': {}, 'content/2011/milonga/index.md': `---\ncategory: Tango, really\n${settings}\n---\n` }));
  expect([event!.category, event!.tags]).toEqual(['Tango, really', tags]);
  expect(warnings).toEqual([]);
});

test.each([['category: [a, b]', /milonga\/index\.md: "category" must be text/], ['tags: { a: b }', /milonga\/index\.md: "tags" must be a list/], ['tags: [[a]]', /"tags" must be a list/]])('%s is refused', async (settings, message) => {
  await expect(scan(await site({ 'content/2011/milonga/a.jpg': {}, 'content/2011/milonga/index.md': `---\n${settings}\n---\n` }))).rejects.toThrow(message);
});
