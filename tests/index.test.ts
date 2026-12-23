import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { addPhotos, findSite, indexSeries } from '../src/index.ts';
import { parseFrontMatter } from '../src/text.ts';
import { addFiles, makeSite, remove } from './helpers.ts';

let dir: string;
afterEach(() => dir && remove(dir));
const X = 'content/2026/anna-and-tom';

test('makes index.md, and later only adds new photos', async () => {
  dir = await makeSite({ [`${X}/b.jpg`]: { tags: { DateTimeOriginal: '2026:05:13 10:00:00' } }, [`${X}/a: 1.jpg`]: { tags: { DateTimeOriginal: '2026:05:12 10:00:00' } }, 'content/portfolio/2025/other/c.jpg': {} });
  const { results } = await indexSeries(dir, join(dir, X));
  expect(results).toEqual([{ file: `${X}/index.md`, created: true, added: ['a: 1.jpg', 'b.jpg'], missing: [] }]);
  const text = await readFile(join(dir, X, 'index.md'), 'utf8');
  expect(parseFrontMatter(text, 'x').data).toEqual({ title: 'Anna And Tom', date: '2026-05-12', photos: { 'a: 1.jpg': { caption: null }, 'b.jpg': { caption: null } } });
  expect((await build(dir)).warnings).toEqual([]);

  const mine = text.replace('b.jpg:\n    caption:', 'b.jpg:\n    caption: "Yes!"   # mine');
  await writeFile(join(dir, X, 'index.md'), mine);
  await addFiles(dir, { [`${X}/c.jpg`]: {} });
  await rename(join(dir, X, 'a: 1.jpg'), join(dir, X, 'z.jpg'));
  expect((await indexSeries(dir)).results.map(({ added, missing }) => ({ added, missing }))).toEqual([{ added: ['c.jpg', 'z.jpg'], missing: ['a: 1.jpg'] }, { added: ['c.jpg'], missing: [] }]);
  expect(await readFile(join(dir, X, 'index.md'), 'utf8')).toBe(mine.replace(/---\n$/, '  c.jpg:\n    caption:\n  z.jpg:\n    caption:\n---\n'));
  const again = await indexSeries(dir);
  expect(again.results.every(({ added, created }) => !added.length && !created)).toBe(true);
  await expect(indexSeries(dir, join(dir, 'content/2020'))).rejects.toThrow(/No series found/);
  expect(await findSite(join(dir, X))).toBe(dir);
});

const ADDED = 'n.jpg:\n    caption:\n';
test.each([
  ['no front matter', 'Hello\n---\nthere', `---\nphotos:\n  ${ADDED}---\nHello\n---\nthere`],
  ['an empty file', '', `---\nphotos:\n  ${ADDED}---\n`],
  ['empty front matter', '---\n---\nHi', `---\nphotos:\n  ${ADDED}---\nHi`],
  ['no photos', '---\ntitle: x # note\n---\nHi', `---\ntitle: x # note\nphotos:\n  ${ADDED}---\nHi`],
  ['empty photos in the middle', '---\nphotos:   # mine\ntitle: x\n---\n', `---\nphotos:   # mine\n  ${ADDED}title: x\n---\n`],
  ['photos in the middle, with an own indent and comments', '---\nphotos:\n    a.jpg: { caption: "x" } # one\n    # two\ntitle:   x\n---\n', `---\nphotos:\n    a.jpg: { caption: "x" } # one\n    n.jpg:\n      caption:\n    # two\ntitle:   x\n---\n`],
  ['a photo without settings', '---\nphotos:\n  a.jpg:\n---\n', `---\nphotos:\n  a.jpg:\n  ${ADDED}---\n`],
  ['a text of several lines', '---\nphotos:\n  a.jpg:\n    caption: |\n      one\n      two\ntitle: x\n---\n', `---\nphotos:\n  a.jpg:\n    caption: |\n      one\n      two\n  ${ADDED}title: x\n---\n`],
  ['Windows line ends', '---\r\nphotos:\r\n  a.jpg: {}\r\n---\r\nHi\r\n', '---\r\nphotos:\r\n  a.jpg: {}\r\n  n.jpg:\r\n    caption:\r\n---\r\nHi\r\n'],
])('adds a photo to %s', (_name, text, expected) => {
  expect(addPhotos(text, ['n.jpg'], 'x').text).toBe(expected);
});

test('refuses what it cannot add to safely', () => {
  for (const photos of ['{ a.jpg: {} }', '{}']) expect(() => addPhotos(`---\nphotos: ${photos}\n---\n`, ['n.jpg'], 'x')).toThrow(/x: /);
});
