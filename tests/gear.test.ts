import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { planFix } from '../src/fix.ts';
import { cameraName, findLenses, readLens } from '../src/gear.ts';
import { answer } from '../src/serve.ts';
import type { GearSettings, RawGear } from '../src/types.ts';
import { files, makeSite, read, remove, SITE, type PhotoSpec } from './helpers.ts';

const LIST = ['Canon 50mm f/1.8', 'Canon 85mm f/1.8', 'Sigma 50mm f/1.4', 'Sigma 24-70mm f/2.8', 'Canon 24-70mm f/2.8', 'Canon 35mm f/1.4'];
const ART = 'Sigma 50mm f/1.4 DG HSM | A or Zeiss Milvus 50mm f/1.4 or Sigma 50mm f/1.5 FF High-Speed Prime | 017 or Tokina Opera 50mm f/1.4 FF';
const TOKINA = 'Sigma 50mm f/1.4 DG HSM | A or Zeiss Milvus 50mm f/1.4 or Tokina Opera 50mm f/1.4 FF';
const settings = (lenses: string[] = [], names: Record<string, string | false> = {}): GearSettings => ({ cameras: new Map(), names: new Map(Object.entries(names)), lenses });
const photo = (lens: string | undefined, lensId: string | undefined, f: number, more: RawGear = {}): RawGear => ({ model: 'Canon EOS 5D Mark II', ...(lens && { lensModel: lens }), ...(lensId && { lensId }), f, ...more });
const names = (photos: RawGear[], lenses: string[] = LIST, own = {}) => findLenses(photos, settings(lenses, own)).map(({ name }) => name);

describe('lenses', () => {
  test('reads names', () => {
    expect(readLens('EF24-70mm f/2.8L USM')).toEqual({ name: 'EF24-70mm f/2.8L USM', min: 24, max: 70, f: 2.8, brand: 'canon', words: ['ef', 'l', 'usm'] });
    expect(readLens('Tokina opera 50mm F1.4 FF')).toMatchObject({ min: 50, max: 50, f: 1.4, brand: 'tokina' });
    expect(readLens('24.0 - 70.0 mm')).toEqual({ name: '24.0 - 70.0 mm', min: 24, max: 70, words: [] });
    expect(readLens('Canon EF 100-400mm f/4.5-5.6L IS USM')).toMatchObject({ min: 100, max: 400, f: 4.5 });
    for (const name of ['0.0 mm', 'Nifty Fifty', '']) expect(readLens(name), name).toBeUndefined();
  });

  test.each([
    ['50mm', 'Sigma 50mm f/1.4 EX DG HSM', 2.8, 'Sigma 50mm f/1.4', 'Sigma 50mm f/1.4 EX DG HSM'],
    ['50mm', ART, 1.4, 'Sigma 50mm f/1.4', '50mm f/1.4'],
    ['Tokina opera 50mm F1.4 FF', TOKINA, 1.4, 'Sigma 50mm f/1.4', 'Tokina opera 50mm F1.4 FF'],
    ['EF50mm f/1.8 STM', 'Canon EF 50mm f/1.8 STM', 1.8, 'Canon 50mm f/1.8', 'Canon EF 50mm f/1.8 STM'],
    ['EF50mm f/1.8 II', 'Canon EF 50mm f/1.8 II', 2.5, 'Canon 50mm f/1.8', 'Canon EF 50mm f/1.8 II'],
    ['50.0 mm', '50.0mm', 1.4, 'Sigma 50mm f/1.4', '50mm f/1.4'],
    ['50.0 mm', '50.0mm', 2, undefined, '50mm f/2'],
    ['24.0 - 70.0 mm', undefined, 2.8, undefined, '24-70mm f/2.8'],
    ['EF85mm f/1.2L II USM', 'Canon EF 85mm f/1.2L II USM', 1.8, 'Canon EF 85mm f/1.2L II USM', 'Canon EF 85mm f/1.2L II USM'],
    ['Helios forty-four', undefined, 2, 'Helios forty-four', 'Helios forty-four'],
    ['5.0 - 70.0 mm', undefined, 4, undefined, undefined],
  ])('%s, %s at f/%s → %s, and without a list %s', (lens, lensId, f, listed, own) => {
    expect(names([photo(lens, lensId, f)])).toEqual([listed]);
    expect(names([photo(lens, lensId, f)], [])).toEqual([own]);
  });

  test('two models of a lens are one, unless the list has both', () => {
    const photos = [photo('50mm', 'Sigma 50mm f/1.4 EX DG HSM', 1.4), photo('50mm', ART, 1.4), photo('Tokina opera 50mm F1.4 FF', TOKINA, 1.4)];
    expect(new Set(names(photos))).toEqual(new Set(['Sigma 50mm f/1.4']));
    const [old, art] = ['Sigma 50mm f/1.4 EX DG HSM', 'Sigma 50mm f/1.4 DG HSM Art'];
    expect(names(photos, [old, art])).toEqual([old, art, art]);
    // A listed Tokina is one: only then the stored name decides.
    expect(names(photos.slice(2), [...LIST, 'Tokina 50mm f/1.4'])).toEqual(['Tokina 50mm f/1.4']);
  });

  test('a lens without an f-number gets the widest aperture of its photos, or the full name in other photos', () => {
    const bare = [photo('30.0 mm', undefined, 2.8), photo('30.0 mm', undefined, 1.4), photo('30mm', undefined, 4)];
    expect(names(bare)).toEqual(['30mm f/1.4', '30mm f/1.4', '30mm f/1.4']);
    const sigma = 'Sigma 30mm f/1.4 DC HSM';
    expect(names([...bare, photo('30mm', sigma, 2)])).toEqual([sigma, sigma, sigma, sigma]);
    expect(names([photo('30.0 mm', undefined, 2.8), photo('EF24-70mm f/2.8L USM', undefined, 2.8)], [])).toEqual(['30mm f/2.8', 'EF24-70mm f/2.8L USM']);
  });

  test('without any name only a lens that is the only one possible counts, as a guess', () => {
    const named = [photo('30mm', 'Sigma 30mm f/1.4 DC HSM', 1.4), photo('EF24-70mm f/2.8L USM', undefined, 2.8)];
    const last = (more: RawGear, f: number, before = named) => findLenses([...before, photo(undefined, undefined, f, more)], settings(LIST)).at(-1);
    expect(last({ mm: 30 }, 1.4)).toEqual({ name: 'Sigma 30mm f/1.4 DC HSM', guessed: true });
    expect(last({ mm: 30 }, 2.8)).toEqual({});
    // Only the 35mm of the list fits, but no photo names it.
    expect(last({ mm: 35 }, 1.4)).toEqual({});
    expect(last({}, 1.4)).toEqual({});
    // The lens of this camera cannot be changed.
    expect(last({ mm: 30, model: 'X100F' }, 1.4)).toEqual({});
    expect(findLenses([photo('iPhone 14 back camera 5.7mm f/1.5', undefined, 1.5, { model: 'iPhone 14' })], settings())).toEqual([{}]);
  });

  test('own names win, and off leaves out', () => {
    const own = { '24.0 - 70.0 mm': 'Sigma 24-70mm f/2.8', '30mm f/1.4': 'My thirty', 'canon ef 85mm f/1.2l ii usm': false as const };
    const photos = [photo('24.0 - 70.0 mm', undefined, 2.8), photo('30.0 mm', undefined, 1.4), photo('EF85mm f/1.2L II USM', 'Canon EF 85mm f/1.2L II USM', 1.2)];
    expect(names(photos, LIST, own)).toEqual(['Sigma 24-70mm f/2.8', 'My thirty', undefined]);
  });
});

test.each([['FUJIFILM', 'X100F', 'Fujifilm X100F'], ['Canon', 'Canon EOS 40D', 'Canon EOS 40D'], ['NIKON CORPORATION', 'NIKON D750', 'NIKON D750'], ['SONY', 'ILCE-7M3', 'Sony ILCE-7M3'], [undefined, 'X', 'X'], ['Canon', undefined, undefined]])('camera %s, %s → %s', (make, model, expected) => {
  expect(cameraName({ ...(make && { make }), ...(model && { model }) })).toBe(expected);
});

let dir = '';
afterEach(() => remove(dir));
const shot = (model: string, lens: string, date: string, f = 2.8): PhotoSpec => ({ tags: { Make: 'Canon', Model: model, ...(lens && { LensModel: lens }), ...(date && { DateTimeOriginal: `${date.replaceAll('-', ':')} 12:00:00` }), FNumber: f, FocalLength: 50 } });
const CONTENT = {
  'content/2011/first/a.jpg': shot('Canon EOS 40D', 'EF50mm f/1.8 II', '2011-03-04'),
  'content/2011/first/b.jpg': shot('Canon EOS 40D', '50mm', '2011-05-04', 1.4),
  'content/2014/later/a.jpg': shot('Canon EOS 5D Mark III', 'EF50mm f/1.8 STM', '2014-02-01'),
  'content/2014/later/b.jpg': shot('Canon EOS 5D Mark III', 'EF50mm f/1.8 STM', '2014-02-03'),
  'content/2014/later/c.jpg': shot('Canon EOS 5D Mark III', '24.0 - 70.0 mm', '2014-02-02'),
  'content/2014/later/d.jpg': shot('Canon EOS 5D Mark III', '24.0 - 70.0 mm', '2014-02-02'),
  'content/2014/later/none.jpg': {},
  'content/2010/draft/index.md': '---\ndraft: true\n---\n',
  'content/2010/draft/a.jpg': shot('Secret', 'Secret 10mm f/1', '2010-01-01'),
  'content/2009/other/index.md': '---\ngear: false\nphotos:\n  hidden.jpg: { hidden: true }\n  mine.jpg: { gear: true }\n---\n',
  'content/2009/other/a.jpg': shot('Secret', 'Secret 10mm f/1', '2009-01-01'),
  'content/2009/other/hidden.jpg': shot('Secret', 'Secret 10mm f/1', '2009-01-01'),
  'content/2009/other/mine.jpg': shot('Compact', '', ''),
};
const GEAR = `gear:\n  cameras: { canon eos 5d mark iii: Canon 5D Mk3 }\n  lenses:\n${LIST.map((lens) => `    - ${lens}\n`).join('')}`;
const make = async (more: string, extra: Record<string, string | PhotoSpec> = {}, site = SITE) => {
  if (dir) await remove(dir);
  dir = await makeSite({ ...CONTENT, ...extra, 'site.yml': site + more });
  return build(dir);
};
const text = (part: string) => part.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const lines = (page: string) => [...page.matchAll(/<h2>([^<]+)<\/h2>|<li>([^]*?)<\/li>/g)].map((match) => match[1] ?? text(match[2]!));

test('the page has all cameras and lenses in order of first use, with links to the first and last photo', async () => {
  const { warnings } = await make(GEAR);
  const page = await read(dir, 'gear/index.html');
  expect(lines(page)).toEqual([
    'Cameras',
    'Canon EOS 40D First photo: 4 March 2011 – Last photo: 4 May 2011 · 2 photos',
    'Canon 5D Mk3 First photo: 1 February 2014 – Last photo: 3 February 2014 · 4 photos',
    'Canon Compact 1 photo',
    'Lenses',
    'Canon 50mm f/1.8 First photo: 4 March 2011 – Last photo: 3 February 2014 · 3 photos',
    'Sigma 50mm f/1.4 First photo: 4 May 2011 · 1 photo',
  ]);
  expect(warnings).toEqual([expect.stringMatching(/^Gear: the lens "24\.0 - 70\.0 mm" of 2 photos with the Canon EOS 5D Mark III can be "Sigma 24-70mm f\/2\.8" or "Canon 24-70mm f\/2\.8"[^]*\n  names:\n    24\.0 - 70\.0 mm: Sigma 24-70mm f\/2\.8$/)]);
  // From 2011 to 2014, with a gap of two years.
  const blocks = [...page.matchAll(/<div class="years" aria-hidden="true">(.*?)<\/div>/g)].map((match) => match[1]!.replace(/<i[^>]*><\/i>/g, 'x').replace(/<b><\/b>/g, '-'));
  expect(blocks).toEqual(['x---', '---x', 'x--x', 'x---']);
  const [first] = /\/2011\/first\/[0-9a-z]{5}(?=")/.exec(page)!;
  expect(await read(dir, `${first.slice(1)}.html`)).toContain('4 March 2011');
  expect(page).not.toMatch(/Secret|<script type="module"/);
  expect(await read(dir, 'sitemap.xml')).toContain('<loc>https://photos.example.com/gear/</loc>');
  expect(page).toContain('<a href="/gear/" aria-current="true">Gear</a>');
});

test('a guess never sets the first date', async () => {
  await make(GEAR, { 'content/2008/old/a.jpg': shot('Canon EOS 40D', '', '2008-01-01', 1.4), 'content/2008/old/b.jpg': shot('Canon EOS 40D', '', '2008-01-01', 2) });
  const page = lines(await read(dir, 'gear/index.html'));
  expect(page).toContain('Sigma 50mm f/1.4 First photo: 4 May 2011 · 2 photos');
  expect(page).toContain('Canon EOS 40D First photo: 1 January 2008 – Last photo: 4 May 2011 · 4 photos');
});

test('names that become the same are one line, and off leaves out', async () => {
  await make('gear:\n  cameras: { Canon EOS 40D: My camera, Canon EOS 5D Mark III: My camera, Canon Compact: off }\n  names: { EF50mm f/1.8 II: Fifty, ef50mm f/1.8 stm: Fifty, 24.0 - 70.0 mm: off }\n');
  expect(lines(await read(dir, 'gear/index.html')).map((line) => line.replace(/ First.* · /, ' · '))).toEqual(['Cameras', 'My camera · 6 photos', 'Lenses', 'Fifty · 3 photos', '50mm f/1.4 · 1 photo']);
});

test.each([['/', ''], ['/repo/', '/repo']])('all links work below %s, also without other overviews', async (path, prefix) => {
  await make('gear: on\ninventory: off\n', {}, SITE.replace('example.com/', `example.com${path}`));
  const page = await read(dir, 'gear/index.html');
  for (const [, url] of page.matchAll(/(?:href|src)="(\/[^"]*)"/g)) expect((await answer(join(dir, 'public'), prefix, url!)).status, url).toBe(200);
  expect(await read(dir, 'index.html')).toContain(`<nav aria-label="Browse"><a href="${prefix}/gear/">Gear</a></nav>`);
});

test('without the setting there is no page, and photo pages are always the same', async () => {
  const photos = async () => (await files(join(dir, 'public'))).filter((file) => /first\/[0-9a-z]{5}\.html$/.test(file));
  const main = async () => Promise.all((await photos()).map(async (file) => /<main[^]*<\/main>/.exec(await read(dir, file))![0]));
  expect((await make('metadata: on\n')).warnings).toEqual([]);
  expect((await files(join(dir, 'public'))).filter((file) => file.startsWith('gear'))).toEqual([]);
  expect(await read(dir, 'index.html')).not.toContain('Gear');
  const before = await main();
  expect(before.join()).toContain('EF50mm f/1.8 II');
  await make(`metadata: on\n${GEAR}`);
  expect(await main()).toEqual(before);
});

test('an address that is in use stops the build', async () => {
  await expect(make('gear: on\n', { 'content/gear.md': 'Hello' })).rejects.toThrow(/"content\/gear\.md" and the page with cameras and lenses get the same URL \(\/gear\/\)/);
  await expect(planFix(dir)).rejects.toThrow(/"content\/gear\.md" and/);
  await expect(make('gear: on\n', { 'content/gear/2012/x/a.jpg': {} })).rejects.toThrow(/"content\/gear" and/);
  await make('', { 'content/gear.md': 'Hello' });
  expect(await read(dir, 'gear/index.html')).toContain('Hello');
});

test('a site without camera data has no page, and says so', async () => {
  dir = await makeSite({ 'content/2012/x/a.jpg': {}, 'site.yml': `${SITE}gear: on\n` });
  expect((await build(dir)).warnings).toEqual([expect.stringContaining('no page /gear/')]);
  expect(await files(join(dir, 'public'))).not.toContain('gear/index.html');
});

test('names cannot add HTML', async () => {
  await make('gear:\n  cameras: { Canon EOS 40D: "<b>x</b>" }\n');
  expect(await read(dir, 'gear/index.html')).toContain('&lt;b&gt;x');
});
