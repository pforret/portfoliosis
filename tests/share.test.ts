import { afterEach, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { describe as describeEvent } from '../src/render/format.ts';
import type { Event } from '../src/types.ts';
import { photoId } from '../src/scan.ts';
import { makeSite, read, remove, SITE } from './helpers.ts';

let dir: string;
afterEach(() => remove(dir));
const meta = (page: string, name: string) => new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`).exec(page)?.[1];

test('the title of a shared page has the site, and that of a series its year once', async () => {
  dir = await makeSite({
    'site.yml': `${SITE}author: Ann\n`,
    'content/portfolio/2021/belgium/a.jpg': {},
    'content/portfolio/2021/belgium/index.md': '---\ncategory: Portrait\ncountry: Belgium\ntags: [studio, film]\n---\n',
    'content/portfolio/2020/winter-2020/a.jpg': {},
    'content/portfolio/2020/winter-2020/index.md': 'Snow everywhere.',
    'content/portfolio/2019/spring/a.jpg': {},
    'content/portfolio/2019/spring/index.md': '---\ndescription: My own words\n---\nNot this.',
  });
  await build(dir);
  const title = async (file: string) => meta(await read(dir, file), 'og:title');
  expect(await title('index.html')).toBe('Test');
  expect(await title('portfolio/index.html')).toBe('Portfolio · Test');
  expect(await title('portfolio/2020/winter-2020/index.html')).toBe('Winter 2020 · Test');
  expect(await title(`portfolio/2021/belgium/${photoId('a.jpg')}.html`)).toBe('Belgium (1 / 1) · Test');
  expect(meta(await read(dir, 'portfolio/2021/index.html'), 'og:description')).toBe('Photos from 2021 by Ann: Belgium');
  const page = await read(dir, 'portfolio/2021/belgium/index.html');
  expect(meta(page, 'og:title')).toBe('Belgium 2021 · Test');
  expect(page).toContain('<title>Belgium · Test</title>');
  for (const name of ['description', 'og:description']) {
    expect(meta(page, name)).toBe('Photos from 2021 by Ann · Portrait · Belgium · 1 photo · studio, film');
    expect(meta(await read(dir, 'portfolio/2020/winter-2020/index.html'), name)).toBe('Snow everywhere.');
    expect(meta(await read(dir, 'portfolio/2019/spring/index.html'), name)).toBe('My own words');
  }
});

test('a description leaves out what is not known, and tags that do not fit', async () => {
  dir = await makeSite({});
  const event = { year: '2021', date: '2021-01-17', exactDate: true, tags: [] as string[], photos: Array(28).fill({}) } as unknown as Event;
  expect(describeEvent(event, { author: 'Ann', lang: 'en' })).toBe('Photos from January 2021 by Ann · 28 photos');
  expect(describeEvent({ ...event, date: '2021-03-01' }, { author: 'Ann', lang: 'fr' })).toContain('mars 2021');
  const text = describeEvent({ ...event, tags: Array.from({ length: 40 }, (_, i) => `tag${i}`) }, { author: 'Ann', lang: 'en' });
  expect(text).toMatch(/^Photos from January 2021 by Ann · 28 photos · tag0, tag1, .*tag\d+$/);
  expect(text.length).toBeLessThanOrEqual(160);
});
