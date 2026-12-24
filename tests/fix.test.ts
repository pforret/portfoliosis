import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { fix, planFix, type Cleaned, type FixOptions } from '../src/fix.ts';
import type { Progress } from '../src/progress.ts';
import { addFiles, files, makeSite, remove, SITE } from './helpers.ts';

const X = 'content/2026/anna-and-tom';
const Y = 'content/portfolio/2025/other';
const INDEX = `---
title: Anna & Tom   # mine
cover: gone.jpg
photos:
  a.jpg:
    caption: "A"
  # the best one
  gone.jpg:
    caption: "Gone"
    id: gone
  b.jpg: { hidden: true }
---
Hello ![](gone.jpg)
`;
const FIXED = INDEX.replace('cover: gone.jpg\n', '').replace(/ {2}gone\.jpg:\n.*\n.*\n/, '');

let dir: string;
beforeEach(async () => {
  dir = await makeSite({ [`${X}/a.jpg`]: { width: 150 }, [`${X}/b.jpg`]: { colour: '#224466' }, [`${X}/index.md`]: INDEX, [`${Y}/c.jpg`]: { colour: '#446622' }, [`${Y}/d.jpg`]: { colour: '#446622' }, [`${Y}/index.md`]: '---\nphotos:\n  c.jpg:\n  old.jpg:\n---\n' });
});
afterEach(() => remove(dir));

const text = (file: string) => readFile(join(dir, file), 'utf8');
const state = async (folder = dir) => Object.fromEntries(await Promise.all((await files(folder)).map(async (file) => [file, createHash('sha256').update(await readFile(join(folder, file))).digest('hex')])));
async function run(options: FixOptions = {}) {
  let cleaned: Cleaned[] = [];
  const made: { file: string; sizes: number[] }[] = [];
  const progress = (step: Progress) => {
    if (step.step === 'photos' && step.file) made.push({ file: join('content', step.file), sizes: step.sizes! });
  };
  const result = await fix(dir, { ...options, cleaned: (results) => (cleaned = results), progress });
  return { result, cleaned, made: made.sort((a, b) => a.file.localeCompare(b.file)) };
}

test('removes deleted photos and the cover, and makes every photo again', async () => {
  const photos = async () => Object.entries(await state()).filter(([file]) => file.startsWith('content/') && file.endsWith('.jpg'));
  const before = await photos();
  const { result, cleaned, made } = await run();
  expect(cleaned).toEqual([{ file: `${X}/index.md`, removed: ['gone.jpg'], cover: 'gone.jpg' }, { file: `${Y}/index.md`, removed: ['old.jpg'] }]);
  expect(await text(`${X}/index.md`)).toBe(FIXED);
  expect(await text(`${Y}/index.md`)).toBe('---\nphotos:\n  c.jpg:\n---\n');
  // c and d are the same picture, so they are made once; both are named.
  expect(made).toEqual([{ file: `${X}/a.jpg`, sizes: [100, 200] }, { file: `${Y}/c.jpg`, sizes: [100, 200, 300] }, { file: `${Y}/d.jpg`, sizes: [100, 200, 300] }]);
  expect(result.warnings).toEqual([]);
  expect(await files(dir)).toContain('public/index.html');

  const second = await run();
  expect(second.cleaned.every(({ removed, cover, problem }) => !removed.length && !cover && !problem)).toBe(true);
  expect(second.made).toEqual(made);
  expect(second.result.encoded).toBeGreaterThan(0);
  expect(await text(`${X}/index.md`)).toBe(FIXED);
  expect(await photos()).toEqual(before);
});

test('clears photos from the cache, damaged and unused ones too, and the page of check, but nothing else', async () => {
  await fix(dir);
  const cache = join(dir, '.cache');
  const isPhoto = (name: string) => /^[0-9a-f]{24}$/.test(name);
  const names = (await readdir(cache)).filter(isPhoto);
  expect(names).toHaveLength(2);
  const good = await state(join(dir, 'public'));
  for (const name of names) await writeFile(join(cache, name, '100.webp'), 'damaged');
  await addFiles(dir, { [`.cache/${'0'.repeat(24)}/images.json`]: '{}', '.cache/tmp-abc/100.webp': 'x', '.cache/preview/index.html': 'x', '.cache/check.json': 'x', '.cache/check.html': 'x', '.cache/fonts/mine.ttf': 'x' });
  await build(dir);
  expect(await state(join(dir, 'public'))).not.toEqual(good);

  await fix(dir);
  expect(await state(join(dir, 'public'))).toEqual(good);
  expect((await readdir(cache)).filter((name) => isPhoto(name) || name.startsWith('tmp-')).sort()).toEqual(names.sort());
  for (const file of ['preview/index.html', 'check.json', 'fonts/mine.ttf']) expect(await readFile(join(cache, file), 'utf8')).toBe('x');
  // The page of check has deleted photos in it.
  expect(await readdir(cache)).not.toContain('check.html');
});

test('a mistake in site.yml does not cost the cache', async () => {
  await fix(dir);
  const before = await state(join(dir, '.cache'));
  await writeFile(join(dir, 'site.yml'), `${SITE}theme: { mode: 7 }\nimages: x\n`);
  await expect(fix(dir)).rejects.toThrow();
  expect(await state(join(dir, '.cache'))).toEqual(before);
});

test('a folder limits the cleaning, but not the photos', async () => {
  await addFiles(dir, { [`${X}/index.md`]: INDEX.replace('cover: gone.jpg\n', '') });
  const { cleaned, made, result } = await run({ folder: join(dir, Y) });
  expect(cleaned.map(({ file }) => file)).toEqual([`${Y}/index.md`]);
  expect(await text(`${X}/index.md`)).toContain('gone.jpg:');
  expect(result.warnings).toEqual([expect.stringContaining('"gone.jpg" does not exist')]);
  expect(made).toHaveLength(3);
});

test('an index.md without photos or that cannot be changed stays, and the rest goes on', async () => {
  const flow = '---\nphotos: { c.jpg: {}, old.jpg: {} }\n---\n';
  const gone = '---\ncover: z.jpg\nphotos:\n  z.jpg:\n---\n';
  await addFiles(dir, { [`${Y}/index.md`]: flow, 'content/2024/away/index.md': gone });
  const { cleaned } = await run();
  expect(cleaned).toEqual([
    { file: 'content/2024/away/index.md', removed: [], problem: expect.stringMatching(/away\/index\.md: not changed, because none of its photos/) },
    { file: `${X}/index.md`, removed: ['gone.jpg'], cover: 'gone.jpg' },
    { file: `${Y}/index.md`, removed: [], problem: expect.stringMatching(/other\/index\.md: .*old\.jpg/) },
  ]);
  expect(await text(`${Y}/index.md`)).toBe(flow);
  expect(await text('content/2024/away/index.md')).toBe(gone);
});

test('a mistake in one index.md stops it before another is changed', async () => {
  await addFiles(dir, { [`${Y}/index.md`]: '---\ntitle: "x\n---\n' });
  await expect(fix(dir)).rejects.toThrow(/other\/index\.md: invalid YAML/);
  expect(await text(`${X}/index.md`)).toBe(INDEX);
});

test('a cover that is hidden is not deleted: it stays, and the build still stops on it', async () => {
  const hidden = '---\ncover: b.jpg\nphotos:\n  b.jpg: { hidden: true }\n---\n';
  await addFiles(dir, { [`${X}/index.md`]: hidden });
  await expect(fix(dir)).rejects.toThrow(/cover "b\.jpg" is not a visible photo/);
  expect(await text(`${X}/index.md`)).toBe(hidden);
});

test('a dry run names the same as the real one, and writes nothing', async () => {
  for (const built of [false, true]) {
    if (built) {
      await run();
      await addFiles(dir, { [`${X}/index.md`]: INDEX });
    }
    const before = await state();
    let cleaned: Cleaned[] = [];
    const plan = await planFix(dir, { cleaned: (results) => (cleaned = results) });
    expect(await state()).toEqual(before);
    const real = await run();
    expect(cleaned).toEqual(real.cleaned);
    expect([...plan.photos].sort()).toEqual(real.made.map(({ file }) => file));
  }
});

test('the command prints every photo and the totals, and --dry-run is refused by other commands', async () => {
  const cli = (...args: string[]) => promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args]);
  // A child process has no fake Google, so this site must not download fonts.
  const config = await text('site.yml');
  await writeFile(join(dir, 'site.yml'), `${config}theme: { font: system }\n`);
  const before = await state();
  for (const [command, ...rest] of [['build', dir], ['deploy', dir], ['init', join(dir, 'new')]]) {
    await expect(cli(command!, ...rest, '--dry-run'), command).rejects.toMatchObject({ code: 1, stderr: '--dry-run is only for index and fix\n' });
  }
  const dry = (await cli('fix', dir, '--dry-run')).stdout.trimEnd().split('\n');
  expect(await state()).toEqual(before);
  expect(dry.slice(0, 5)).toEqual([`${X}/index.md: would remove 1 deleted photo and the cover`, '  gone.jpg', '  cover: gone.jpg', `${Y}/index.md: would remove 1 deleted photo`, '  old.jpg']);
  expect(dry.slice(5)).toEqual([
    ...[1, 2, 3].map((n) => expect.stringMatching(new RegExp(`^Would rebuild ${n}/3 {2}content/.*\\.jpg$`))),
    'Nothing was changed. fix would remove 2 deleted photos from 2 index.md, and rebuild 3 photos',
  ]);

  const real = (await cli('fix', join(dir, X))).stdout.trimEnd().split('\n');
  expect(real.slice(0, 3)).toEqual([`${X}/index.md: removed 1 deleted photo and the cover`, '  gone.jpg', '  cover: gone.jpg']);
  expect(real.slice(3, 6).sort((a, b) => a.length - b.length).map((line) => line.replace(/^Rebuilt \d\/3 {2}/, ''))).toEqual(expect.arrayContaining([`${X}/a.jpg  (100, 200, preview)`, `${Y}/c.jpg  (100, 200, 300, preview)`]));
  expect(real.at(-1)).toMatch(/^1 deleted photo removed from 1 index\.md, 3 photos rebuilt, \d+ pages, \d+\.\d MB$/);
  expect(real).toHaveLength(7);
});
