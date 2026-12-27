import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { planFix } from '../src/fix.ts';
import { answer } from '../src/serve.ts';
import { files, makeSite, read, remove, SITE } from './helpers.ts';

let dir = '';
afterEach(() => remove(dir));
const EVIL = '<b>"x"</b>';

/** One photo and an index.md for each series; the year is in the name. */
const series = (all: Record<string, string>) =>
  Object.fromEntries(Object.entries(all).flatMap(([path, settings]) => [[`content/${path}/a.jpg`, {}], [`content/${path}/index.md`, `---\n${settings}\n---\n`]]));
const make = async (all: Record<string, string>, more: Parameters<typeof makeSite>[0] = {}) => {
  if (dir) await remove(dir);
  dir = await makeSite({ ...series(all), ...more });
  return build(dir);
};
const made = async () => (await files(join(dir, 'public'))).filter((file) => /^(tags|categories|countries|locations)\/|flags/.test(file));
/** Address and text of the links in a part of a page. */
const links = (page: string, part: RegExp) =>
  [...(part.exec(page)?.[0] ?? '').matchAll(/<a href="([^"]+)"[^>]*>([^]*?)<\/a>/g)].map((match) => [match[1], match[2]!.replace(/<span class="frame"[^]*?<img[^>]*><\/span>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]);
const COVERS = /<ul class="rows covers">[^]*?<\/ul>/;
const HEADING = /<div class="heading">[^]*?\n<ul class="rows/;
const FOOTER = /<footer[^]*<\/footer>/;

const TANGO = {
  '2011/milonga': 'title: Milonga\ndate: 2011-12-28\nlocation: Buenos Aires\ncountry: Argentina\ncategory: Tango\ntags: [night, Black & white]',
  '2012/cafe': 'title: Café\ndate: 2012-05-01\nlocation: Buenos Aires, Argentina\ncategory: tango\ntags: [Night]',
  'work/2013/cambridge': 'title: Punting\ndate: 2013-05-01\nlocation: Cambridge\ncountry: UK',
  'work/2014/harvard': 'title: Harvard\ndate: 2014-05-01\nlocation: Cambridge\ncountry: USA\ntags: [10 years, 9 years]',
  '2015/secret': 'draft: true\ntags: [secret]\ncountry: Peru',
  '2016/plain': 'title: Plain\ndate: 2016-01-01',
};

test('makes an overview of each kind, and a page for each name', async () => {
  expect((await make(TANGO)).warnings).toEqual([]);
  expect(await made()).toEqual([
    ...['ar', 'gb', 'us'].map((code) => expect.stringMatching(new RegExp(`^assets/flags-[\\d.]+/${code}\\.svg$`))),
    'categories/index.html', 'categories/tango/index.html',
    'countries/argentina/index.html', 'countries/index.html', 'countries/uk/index.html', 'countries/usa/index.html',
    'locations/argentina/buenos-aires/index.html', 'locations/index.html', 'locations/uk/cambridge/index.html', 'locations/usa/cambridge/index.html',
    'tags/10-years/index.html', 'tags/9-years/index.html', 'tags/black-white/index.html', 'tags/index.html', 'tags/night/index.html',
  ]);
  // The name is that of the newest series, and numbers are sorted as numbers.
  expect(links(await read(dir, 'tags/index.html'), COVERS)).toEqual([
    ['/tags/9-years/', '9 years 1 series'], ['/tags/10-years/', '10 years 1 series'], ['/tags/black-white/', 'Black &amp; white 1 series'], ['/tags/night/', 'Night 2 series'],
  ]);
  expect(await read(dir, 'tags/index.html')).toContain('src="/2012/cafe/img/');
  expect(links(await read(dir, 'countries/index.html'), COVERS)).toEqual([['/countries/argentina/', 'Argentina 2 series'], ['/countries/uk/', 'UK 1 series'], ['/countries/usa/', 'USA 1 series']]);
  expect(await read(dir, 'countries/index.html')).toContain('src="/2012/cafe/img/');
  expect(links(await read(dir, 'locations/index.html'), COVERS)).toEqual([
    ['/locations/argentina/buenos-aires/', 'Buenos Aires Argentina · 2 series'], ['/locations/uk/cambridge/', 'Cambridge UK · 1 series'], ['/locations/usa/cambridge/', 'Cambridge USA · 1 series'],
  ]);
  for (const page of ['tags/night', 'categories/tango', 'countries/argentina', 'locations/argentina/buenos-aires']) {
    expect(links(await read(dir, `${page}/index.html`), COVERS), page).toEqual([['/2012/cafe/', 'Café Buenos Aires, Argentina · 1 May 2012'], ['/2011/milonga/', 'Milonga Buenos Aires, Argentina · 28 December 2011']]);
  }
  expect(await read(dir, 'locations/uk/cambridge/index.html')).toContain('<title>Cambridge, UK · Test</title>');
  const sitemap = await read(dir, 'sitemap.xml');
  for (const path of ['tags/', 'tags/night/', 'locations/uk/cambridge/']) expect(sitemap).toContain(`<loc>https://photos.example.com/${path}</loc>`);
  expect(JSON.stringify(await made()) + sitemap).not.toMatch(/secret|peru/);
});

test('a series links to its pages, and the footer to the overviews', async () => {
  await make(TANGO);
  const page = await read(dir, '2011/milonga/index.html');
  expect(links(page, HEADING).slice(2)).toEqual([
    ['/categories/tango/', 'Tango'], ['/locations/argentina/buenos-aires/', 'Buenos Aires'], ['/countries/argentina/', 'Argentina'], ['/tags/night/', 'night'], ['/tags/black-white/', 'Black &amp; white'],
  ]);
  for (const file of ['index.html', '404.html', '2016/plain/index.html']) {
    expect(links(await read(dir, file), FOOTER), file).toEqual([['/categories/', 'Categories'], ['/tags/', 'Tags'], ['/countries/', 'Countries'], ['/locations/', 'Locations']]);
  }
  expect(await read(dir, 'tags/night/index.html')).toContain('<a href="/tags/" aria-current="true">Tags</a>');
  expect(await read(dir, '2016/plain/index.html')).not.toMatch(/class="(tags|flag)/);
  // Texts for search engines, link previews and chatbots have no flag.
  expect(page).toContain('<meta name="description" content="Photos from December 2011 by Test · Tango · Buenos Aires, Argentina · 1 photo · night, Black &amp; white">');
  for (const file of ['feed.xml', 'llms.txt']) expect(await read(dir, file)).toMatch(/Buenos Aires, Argentina · 28 December 2011/);
});

test.each([['/', ''], ['/repo/', '/repo']])('all links and flags exist, below %s', async (path, prefix) => {
  for (const setting of ['', 'inventory: off\n', 'inventory: [locations]\n']) {
    await make(TANGO, { 'site.yml': `${SITE.replace('photos.example.com/', `photos.example.com${path}`)}${setting}` });
    const used = new Set<string>();
    for (const file of (await files(join(dir, 'public'))).filter((name) => name.endsWith('.html'))) {
      const page = await read(dir, file);
      for (const match of page.matchAll(/class="flag" style="background-image:url\('([^']+)'\)"/g)) used.add(match[1]!);
      for (const [, url] of page.matchAll(/(?:href|src)="(\/[^"]*)"/g)) expect((await answer(join(dir, 'public'), prefix, url!)).status, `${file}: ${url}`).toBe(200);
    }
    // Also without overviews the country has its flag.
    expect([...used].map((url) => url.replace(`${prefix}/`, '')).sort()).toEqual((await made()).filter((file) => file.includes('flags')));
    expect(used.size).toBe(3);
  }
});

test('site.yml limits the overviews', async () => {
  await make(TANGO, { 'site.yml': `${SITE}inventory: [countries]\n` });
  expect((await made()).filter((file) => file.endsWith('index.html')).every((file) => file.startsWith('countries/'))).toBe(true);
  expect(links(await read(dir, 'index.html'), FOOTER)).toEqual([['/countries/', 'Countries']]);
  const page = await read(dir, '2011/milonga/index.html');
  expect(links(page, HEADING).slice(2)).toEqual([['/countries/argentina/', 'Argentina']]);
  expect(page).toContain('<li>night</li>');
  await make(TANGO, { 'site.yml': `${SITE}inventory: off\n` });
  expect((await made()).filter((file) => file.endsWith('index.html'))).toEqual([]);
  expect(await read(dir, 'index.html')).not.toContain('aria-label="Browse"');
});

test('a section or page may have the address of an overview that is not made', async () => {
  const plain = { '2016/plain': 'title: Plain', 'tags/2016/other': 'title: Other' };
  const page = { 'content/countries.md': 'Hello' };
  expect((await make(plain, page)).warnings).toEqual([]);
  expect((await made()).filter((file) => file.endsWith('index.html'))).toEqual(['countries/index.html', 'tags/2016/index.html', 'tags/2016/other/index.html', 'tags/index.html']);
  expect(await read(dir, 'index.html')).not.toContain('aria-label="Browse"');

  await expect(make({ ...plain, '2017/x': 'tags: [a]' }, page)).rejects.toThrow(/"content\/tags" and the overview of all tags get the same URL \(\/tags\/\).*"inventory:"/);
  await expect(planFix(dir)).rejects.toThrow(/"content\/tags" and the overview/);
  await expect(make({ '2017/x': 'country: Peru' }, page)).rejects.toThrow(/"content\/countries\.md" and the overview of all countries/);
  await make({ ...plain, '2017/x': 'tags: [a]\ncategory: b' }, { ...page, 'site.yml': `${SITE}inventory: [categories]\n` });
  expect(await made()).toContain('categories/b/index.html');
});

test('names without letters for a URL never stop the build', async () => {
  const { warnings } = await make({ '2017/x': 'location: 東京\ncountry: JP\ntags: [夜, night]\ncategory: 旅' }, { 'site.yml': `${SITE}lang: ja\n` });
  expect(warnings).toEqual([expect.stringContaining('category "旅"'), expect.stringContaining('tag "夜"'), expect.stringContaining('location "東京"')]);
  expect((await made()).filter((file) => file.endsWith('.html'))).toEqual(['countries/index.html', 'countries/jp/index.html', 'tags/index.html', 'tags/night/index.html']);
  const page = await read(dir, '2017/x/index.html');
  for (const text of ['旅 · 東京, <a href="/countries/jp/">', '日本</span>', '<li>夜</li>']) expect(page).toContain(text);
});

test('two names for one country give a warning', async () => {
  const { warnings } = await make({ '2017/x': 'country: USA', '2016/y': 'country: United States', '2015/z': 'country: Peru' });
  expect(warnings).toEqual([expect.stringMatching(/^"USA" and "United States" are the same country/)]);
});

test('settings cannot add HTML to a page', async () => {
  await make({ '2017/x': `location: '${EVIL}'\ncountry: '${EVIL}'\ncategory: '${EVIL}'\ntags: ['${EVIL}']` });
  for (const file of (await files(join(dir, 'public'))).filter((name) => name.endsWith('.html'))) expect(await read(dir, file), file).not.toContain('<b>');
  expect(await read(dir, 'tags/index.html')).toContain('&lt;b&gt;');
});
