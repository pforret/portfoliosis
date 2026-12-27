import { execFile } from 'node:child_process';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { addPhotos, findSite, indexSeries, removePhotos } from '../src/index.ts';
import { parseFrontMatter } from '../src/text.ts';
import { addFiles, files, makeSite, remove } from './helpers.ts';

let dir: string;
afterEach(() => dir && remove(dir));
const X = 'content/2026/anna-and-tom';

test('makes index.md, and later adds new photos and removes those that are gone', async () => {
  dir = await makeSite({ [`${X}/b.jpg`]: { tags: { DateTimeOriginal: '2026:05:13 10:00:00' } }, [`${X}/a: 1.jpg`]: { tags: { DateTimeOriginal: '2026:05:12 10:00:00' } }, 'content/portfolio/2025/other/c.jpg': {} });
  const { results } = await indexSeries(dir, join(dir, X));
  expect(results).toEqual([{ file: `${X}/index.md`, created: true, added: ['a: 1.jpg', 'b.jpg'], removed: [] }]);
  const text = await readFile(join(dir, X, 'index.md'), 'utf8');
  expect(parseFrontMatter(text, 'x').data).toEqual({ title: 'Anna And Tom', date: '2026-05-12', photos: { 'a: 1.jpg': { caption: null }, 'b.jpg': { caption: null } } });
  expect((await build(dir)).warnings).toEqual([]);

  const mine = text.replace('b.jpg:\n    caption:', 'b.jpg:\n    caption: "Yes!"   # mine');
  await writeFile(join(dir, X, 'index.md'), mine);
  await addFiles(dir, { [`${X}/c.jpg`]: {} });
  await rename(join(dir, X, 'a: 1.jpg'), join(dir, X, 'z.jpg'));
  expect((await indexSeries(dir)).results.map(({ added, removed }) => ({ added, removed }))).toEqual([{ added: ['c.jpg', 'z.jpg'], removed: ['a: 1.jpg'] }, { added: ['c.jpg'], removed: [] }]);
  expect(await readFile(join(dir, X, 'index.md'), 'utf8')).toBe(mine.replace(/ {2}["']?a: 1\.jpg["']?:\n {4}caption:\n/, '').replace(/---\n$/, '  c.jpg:\n    caption:\n  z.jpg:\n    caption:\n---\n'));
  const again = await indexSeries(dir);
  expect(again.results.every(({ added, removed, created }) => !added.length && !removed.length && !created)).toBe(true);
  await expect(indexSeries(dir, join(dir, 'content/2020'))).rejects.toThrow(/No series found/);
  expect(await findSite(join(dir, X))).toBe(dir);
});

test('removes the cover too, also when every photo was renamed, and leaves what it cannot remove safely', async () => {
  const Y = 'content/2025/other';
  const away = '---\nphotos:\n  z.jpg:\n    caption: Z\n---\n';
  const alias = '---\nphotos:\n  x.jpg: &same\n    caption: x\n  a.jpg: *same\n---\n';
  dir = await makeSite({
    [`${X}/new.jpg`]: {}, [`${X}/index.md`]: '---\ncover: old.jpg\nphotos:\n  old.jpg:\n    caption: Old\n---\nHi\n',
    [`${Y}/a.jpg`]: {}, [`${Y}/index.md`]: alias,
    'content/2024/away/index.md': away,
  });
  const { results } = await indexSeries(dir);
  expect(results).toEqual([
    { file: 'content/2024/away/index.md', created: false, added: [], removed: [], problem: expect.stringMatching(/none of its photos/) },
    { file: `${Y}/index.md`, created: false, added: [], removed: [], problem: expect.stringMatching(/by hand: x\.jpg/) },
    { file: `${X}/index.md`, created: false, added: ['new.jpg'], removed: ['old.jpg'], cover: 'old.jpg' },
  ]);
  expect(await readFile(join(dir, X, 'index.md'), 'utf8')).toBe('---\nphotos:\n  new.jpg:\n    caption:\n---\nHi\n');
  expect(await readFile(join(dir, Y, 'index.md'), 'utf8')).toBe(alias);
  expect(await readFile(join(dir, 'content/2024/away/index.md'), 'utf8')).toBe(away);
});

test('a dry run tells the same as the real one, and writes nothing', async () => {
  const Y = 'content/2025/other';
  const mine = '---\nphotos:\n  a.jpg:\n  old.jpg:\n---\n';
  dir = await makeSite({ [`${X}/a.jpg`]: {}, [`${X}/b.jpg`]: {}, [`${X}/index.md`]: mine, [`${Y}/c.jpg`]: {} });
  const before = await files(dir);
  const cli = async (...args: string[]) => (await promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'index', dir, ...args])).stdout;
  expect(await cli('--dry-run')).toBe(`${Y}/index.md: would be made, with 1 photo\n${X}/index.md: would add b.jpg; would remove old.jpg\nNothing was changed.\n`);
  const dry = await indexSeries(dir, dir, true);
  expect(await files(dir)).toEqual(before);
  expect(await readFile(join(dir, X, 'index.md'), 'utf8')).toBe(mine);
  expect(await indexSeries(dir)).toEqual(dry);
  expect(await files(dir)).toContain(`${Y}/index.md`);

  // What cannot be changed safely is reported already.
  await writeFile(join(dir, X, 'index.md'), '---\nphotos: { a.jpg: {} }\n---\n');
  await expect(indexSeries(dir, dir, true)).rejects.toThrow(/line of its own/);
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

const list = (...names: string[]) => names.map((name) => `  ${name}:\n    caption: "${name}"\n`).join('');
test.each([
  ['the first photo', `---\nphotos:\n${list('x.jpg', 'a.jpg', 'b.jpg')}---\nHi`, `---\nphotos:\n${list('a.jpg', 'b.jpg')}---\nHi`],
  ['a photo in the middle', `---\nphotos:\n${list('a.jpg', 'x.jpg', 'b.jpg')}---\nHi`, `---\nphotos:\n${list('a.jpg', 'b.jpg')}---\nHi`],
  ['the last photo', `---\nphotos:\n${list('a.jpg', 'x.jpg')}---\nHi`, `---\nphotos:\n${list('a.jpg')}---\nHi`],
  ['the last two photos', `---\nphotos:\n${list('a.jpg', 'x.jpg', 'y.jpg')}---\nHi`, `---\nphotos:\n${list('a.jpg')}---\nHi`],
  ['the only photo', `---\ntitle: T\nphotos:\n${list('x.jpg')}---\nHi`, '---\ntitle: T\nphotos:\n---\nHi'],
  ['the last photo, with an empty line below it', `---\nphotos:\n${list('a.jpg', 'x.jpg')}\n---\nHi`, `---\nphotos:\n${list('a.jpg')}\n---\nHi`],
  ['a photo between comments', '---\nphotos: # mine\n  # one\n  x.jpg: # gone\n    # inside\n    caption: "x" # gone\n  # two\n  a.jpg: {} # stays\n  # three\n---\n', '---\nphotos: # mine\n  # one\n  # two\n  a.jpg: {} # stays\n  # three\n---\n'],
  ['a photo without settings', '---\nphotos:\n  x.jpg: # gone\n  # stays\n  a.jpg:\n  y.jpg:\n---\n', '---\nphotos:\n  # stays\n  a.jpg:\n---\n'],
  ['a text of several lines', '---\nphotos:\n  x.jpg:\n    caption: |\n      one\n\n      two\n  a.jpg:\n    caption: >\n      three\n      four\n  y.jpg:\n    caption: |\n      five\ntitle:   T\n---\n', '---\nphotos:\n  a.jpg:\n    caption: >\n      three\n      four\ntitle:   T\n---\n'],
  ['settings between { } over two lines', '---\nphotos:\n  x.jpg: { caption: "x",\n    alt: "y" }\n  a.jpg: {}\n---\n', '---\nphotos:\n  a.jpg: {}\n---\n'],
  ['a quoted name', '---\nphotos:\n  "x: 1.jpg":\n    caption:\n  \'a.jpg\': {}\n---\n', '---\nphotos:\n  \'a.jpg\': {}\n---\n'],
  ['Windows line ends', '---\r\nphotos:\r\n  a.jpg: {}\r\n  x.jpg:\r\n    caption: |\r\n      x\r\n---\r\nHi\r\n', '---\r\nphotos:\r\n  a.jpg: {}\r\n---\r\nHi\r\n'],
  ['a cover', '---\ntitle: T\ncover: x.jpg # best\n# cover: a.jpg\nphotos:\n  a.jpg:\n---\n', '---\ntitle: T\n# cover: a.jpg\nphotos:\n  a.jpg:\n---\n'],
  ['a cover below the photos', '---\nphotos:\n  x.jpg:\n  a.jpg:\n  y.jpg:\ncover: X.JPG\n---\n', '---\nphotos:\n  a.jpg:\n---\n'],
  ['only a cover', '---\ncover: x.jpg\n---\nHi', '---\n---\nHi'],
  ['photos before other settings', '---\nphotos:\n  x.jpg:\n\ntitle: T # t\n---\n', '---\nphotos:\n\ntitle: T # t\n---\n'],
  ['nothing', '---\ncover: A.JPG\nphotos: { B.jpg: {} }\n---\nx.jpg', '---\ncover: A.JPG\nphotos: { B.jpg: {} }\n---\nx.jpg'],
  ['nothing without front matter', 'cover: x.jpg', 'cover: x.jpg'],
])('removes %s', (_name, text, expected) => {
  expect(removePhotos(text, ['a.jpg', 'b.JPG'], 'x').text).toBe(expected);
});

test('tells what was removed, and refuses what it cannot remove safely', () => {
  expect(removePhotos('---\ncover: X.jpg\nphotos:\n  x.jpg:\n  a.jpg:\n---\n', ['a.jpg'], 'x')).toMatchObject({ removed: ['x.jpg'], cover: 'X.jpg' });
  expect(removePhotos('---\ncover: a.jpg\n---\n', ['a.jpg'], 'x')).not.toHaveProperty('cover');
  expect(() => removePhotos('---\nphotos: { x.jpg: {}, a.jpg: {} }\n---\n', ['a.jpg'], 'where')).toThrow(/where: .*\{ \.\.\. \}.*x\.jpg/);
  expect(() => removePhotos('---\nphotos:\n  x.jpg: &same\n    caption: x\n  a.jpg: *same\n---\n', ['a.jpg'], 'where')).toThrow(/where: .*by hand: x\.jpg/);
  expect(() => removePhotos('---\n{ title: T, cover: x.jpg }\n---\n', ['a.jpg'], 'where')).toThrow(/where: .*by hand: "cover: x\.jpg"/);
});
