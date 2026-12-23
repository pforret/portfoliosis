import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { makeSite, read, remove, SITE } from './helpers.ts';

let dir: string;
let xml: string;
let items: string[];
beforeAll(async () => {
  dir = await makeSite({
    'site.yml': SITE.replace('photos.example.com/', 'user.github.io/repo/').replace('title: Test', 'title: Me & <you>'),
    ...Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`content/portfolio/2018/e${i}/IMG_201803${String(i + 1).padStart(2, '0')}_235900.jpg`, {}])),
    'content/portfolio/2019/evil/IMG_20190315_003844.jpg': {},
    'content/portfolio/2019/evil/index.md': '---\ntitle: "A & <b>"\n---\nSome <i>text</i> & more',
    'content/portfolio/2020/undated/a.jpg': {},
  });
  await build(dir);
  xml = await read(dir, 'feed.xml');
  items = xml.match(/<item>[\s\S]*?<\/item>/g)!;
});
afterAll(() => remove(dir));

test('the 20 newest events, newest first', () => {
  const titles = items.map((item) => /<title>(.*?)<\/title>/.exec(item)![1]);
  expect(titles).toHaveLength(20);
  expect(titles.slice(0, 4)).toEqual(['Undated', 'A &amp; &lt;b&gt;', 'E22', 'E21']);
});

test('dates are those of the event in every time zone, and left out when only the year is known', () => {
  expect(items[0]).not.toContain('pubDate');
  expect(items[1]).toContain('<pubDate>Fri, 15 Mar 2019 00:38:44 GMT</pubDate>');
  expect(items[2]).toContain('<pubDate>Fri, 23 Mar 2018 23:59:00 GMT</pubDate>');
});

test('full addresses, escaped text and the size of the picture', async () => {
  const event = 'https://user.github.io/repo/portfolio/2019/evil/';
  expect(xml).toContain('<title>Me &amp; &lt;you&gt;</title>');
  expect(xml).toContain('<atom:link href="https://user.github.io/repo/feed.xml" rel="self"');
  expect(items[1]).toContain(`<guid>${event}</guid>`);
  expect(items[1]).toContain('Some text &amp;amp; more');
  const [, path, length] = /<enclosure url="https:\/\/user\.github\.io\/repo\/([^"]+)" length="(\d+)" type="image\/jpeg"\/>/.exec(items[1]!)!;
  expect((await stat(join(dir, 'public', path!))).size).toBe(Number(length));
  expect(await read(dir, 'index.html')).toContain('type="application/rss+xml" title="Me &amp; &lt;you&gt;" href="/repo/feed.xml"');
});
