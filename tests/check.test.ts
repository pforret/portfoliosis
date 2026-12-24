import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp, { type Sharp } from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { checkPhotos, measure, reasons } from '../src/check.ts';
import { writeReport } from '../src/report.ts';
import { addFiles, files, makeSite, remove } from './helpers.ts';

/** A drawn picture with sharp edges in every direction. */
async function drawing(): Promise<Buffer> {
  const shapes = Array.from({ length: 60 }, (_, i) =>
    `<rect x="${(i * 137) % 1100}" y="${(i * 89) % 720}" width="${40 + (i * 31) % 120}" height="${30 + (i * 53) % 100}" fill="hsl(${i * 47},60%,${10 + (i * 29) % 80}%)" transform="rotate(${i * 13} 600 400)"/>`);
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#555"/>${shapes.join('')}</svg>`)).flatten().png().toBuffer();
}

/** The same grain every time. */
async function grain(picture: Buffer, strength = 30): Promise<Buffer> {
  const { data, info } = await sharp(picture).raw().toBuffer({ resolveWithObject: true });
  let seed = 7;
  for (let i = 0; i < data.length; i += info.channels) {
    let extra = 0;
    for (let k = 0; k < 3; k++) {
      seed = (seed * 48271) % 2147483647;
      extra += seed / 2147483647 - 0.5;
    }
    for (let c = 0; c < info.channels; c++) data[i + c] = Math.max(0, Math.min(255, data[i + c]! + extra * 2 * strength));
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

const PICTURES = ['sharp', 'grain', 'soft', 'softer', 'softerGrain', 'flat', 'dark', 'white'] as const;
const pictures = {} as Record<(typeof PICTURES)[number], Buffer>;
beforeAll(async () => {
  const picture = await drawing();
  const jpeg = (image: Sharp) => image.jpeg({ quality: 92 }).toBuffer();
  const blurred = await sharp(picture).blur(6).png().toBuffer();
  Object.assign(pictures, {
    sharp: await jpeg(sharp(picture)),
    grain: await jpeg(sharp(await grain(picture))),
    soft: await jpeg(sharp(picture).blur(4)),
    softer: await jpeg(sharp(blurred)),
    softerGrain: await jpeg(sharp(await grain(blurred))),
    flat: await jpeg(sharp(picture).linear(0.35, 80)),
    dark: await jpeg(sharp(picture).linear(0.3, 0)),
    white: await jpeg(sharp(picture).linear(3, 0)),
  });
});

describe('one photo', () => {
  test.each([
    ['sharp', []], ['grain', []], ['soft', ['too blurry']], ['softer', ['too blurry']], ['softerGrain', ['too blurry']],
    ['flat', ['too flat']], ['dark', ['too dark']], ['white', ['overexposed']],
  ] as const)('%s: %j', async (name, expected) => {
    expect(reasons(await measure(pictures[name]))).toEqual(expected);
  });

  test('grain hardly changes the sharpness', async () => {
    const [plain, grainy] = [await measure(pictures.sharp), await measure(pictures.grain)];
    expect(Math.abs(grainy.sharpness / plain.sharpness - 1)).toBeLessThan(0.05);
  });

  test('a photo that is turned, grey, transparent, tiny or of one colour can be measured', async () => {
    const plain = await measure(pictures.sharp);
    const turned = await sharp(pictures.sharp).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    expect((await measure(turned)).sharpness).toBeCloseTo(plain.sharpness, 0);
    expect(reasons(await measure(await sharp(pictures.sharp).greyscale().toColourspace('b-w').jpeg().toBuffer()))).toEqual([]);
    expect(reasons(await measure(await sharp(pictures.sharp).ensureAlpha(0.99).png().toBuffer()))).toEqual([]);
    for (const [width, height] of [[1, 1], [12, 8], [300, 200]] as const) {
      const values = await measure(await sharp({ create: { width, height, channels: 3, background: '#8a4b2f' } }).png().toBuffer());
      expect(Object.values(values).every(Number.isFinite)).toBe(true);
    }
  });

  test('two reasons go together, but dark or flat is not also blurry', () => {
    expect(reasons({ sharpness: 1, range: 200, light: 255, white: 0.2 })).toEqual(['too blurry', 'overexposed']);
    expect(reasons({ sharpness: 1, range: 100, light: 200, white: 0 })).toEqual(['too flat']);
    expect(reasons({ sharpness: 1, range: 50, light: 60, white: 0 })).toEqual(['too dark']);
    expect(reasons({ sharpness: 1.8, range: 125, light: 100, white: 0.15 })).toEqual([]);
  });
});

describe('a site', () => {
  const X = 'content/2026/anna-and-tom';
  const Y = 'content/portfolio/2025/other';
  let dir: string;
  const put = (file: string, name: keyof typeof pictures) => writeFile(join(dir, file), pictures[name]);
  const named = async (folder?: string) => (await checkPhotos(dir, folder && join(dir, folder))).results.map(({ file }) => file);
  const CACHE = () => join(dir, '.cache/check.json');

  beforeEach(async () => {
    dir = await makeSite({ [`${X}/a.jpg`]: {}, [`${X}/b.jpg`]: {}, [`${X}/c.jpg`]: {}, [`${X}/d.jpg`]: {}, [`${X}/deeper/x.txt`]: 'x', [`${Y}/e.jpg`]: {}, [`${Y}/index.md`]: '---\ndraft: true\n---\n' });
    for (const [file, name] of [['a', 'flat'], ['b', 'soft'], ['c', 'softer'], ['d', 'sharp']] as const) await put(`${X}/${file}.jpg`, name);
    await put(`${Y}/e.jpg`, 'soft');
  });
  afterEach(() => remove(dir));

  test('lists the blurriest photos of each series first, then the others, also of drafts', async () => {
    const { results, checked, warnings } = await checkPhotos(dir);
    expect(results.map(({ file, reasons }) => ({ file, reasons }))).toEqual([
      { file: `${X}/c.jpg`, reasons: ['too blurry'] }, { file: `${X}/b.jpg`, reasons: ['too blurry'] }, { file: `${X}/a.jpg`, reasons: ['too flat'] },
      { file: `${Y}/e.jpg`, reasons: ['too blurry'] },
    ]);
    expect({ checked, warnings }).toEqual({ checked: 5, warnings: [] });
  });

  test('a folder limits it to the series in it, or to the series it is in', async () => {
    expect(await named('content/portfolio')).toEqual([`${Y}/e.jpg`]);
    expect(await named(`${X}/deeper`)).toEqual([`${X}/c.jpg`, `${X}/b.jpg`, `${X}/a.jpg`]);
    await expect(checkPhotos(dir, join(dir, 'content/2020'))).rejects.toThrow(/No series found/);
  });

  test('leaves out hidden photos and those with check: false, and the build knows the setting', async () => {
    await addFiles(dir, { [`${X}/index.md`]: '---\nphotos:\n  B.JPG: { check: false }\n  a.jpg: { hidden: true }\n  c.jpg:\n---\n' });
    expect(await named(X)).toEqual([`${X}/c.jpg`]);
    await addFiles(dir, { [`${X}/index.md`]: '---\ncheck: false\nphotos:\n  b.jpg: { check: true }\n---\n' });
    expect(await named(X)).toEqual([`${X}/b.jpg`]);
    expect((await build(dir)).warnings).toEqual([]);
    await addFiles(dir, { [`${X}/index.md`]: '---\nphotos:\n  b.jpg: { check: maybe }\n---\n' });
    await expect(named(X)).rejects.toThrow(/b\.jpg.*"check" must be true or false/);
  });

  test('measures only photos that are new or changed', async () => {
    const measured = async (folder?: string) => (await checkPhotos(dir, folder && join(dir, folder))).measured;
    expect(await measured()).toBe(5);
    const first = await named();
    expect(await measured()).toBe(0);
    expect(await named()).toEqual(first);

    await put(`${X}/d.jpg`, 'softer');
    expect(await measured()).toBe(1);
    await utimes(join(dir, X, 'a.jpg'), new Date(0), new Date(0));
    expect(await measured()).toBe(1);

    await rm(join(dir, X, 'a.jpg'));
    expect(await measured(X)).toBe(0);
    expect(Object.keys((JSON.parse(await readFile(CACHE(), 'utf8')) as { photos: object }).photos).sort()).toEqual([`${X}/b.jpg`, `${X}/c.jpg`, `${X}/d.jpg`, `${Y}/e.jpg`]);
    // The other series is still known.
    expect(await measured()).toBe(0);

    for (const damaged of ['{"version":1,"pho', '[]', '{"version":1}', '{"version":0,"photos":{}}']) {
      await writeFile(CACHE(), damaged);
      expect(await measured(), damaged).toBe(4);
    }
  });

  test('a file that is not a photo gives a warning, and the rest is checked', async () => {
    await addFiles(dir, { [`${X}/bad.jpg`]: 'not a photo' });
    const { results, checked, warnings } = await checkPhotos(dir, join(dir, X));
    expect(warnings).toEqual([expect.stringMatching(/anna-and-tom\/bad\.jpg: cannot be measured/)]);
    expect([results.length, checked]).toEqual([3, 4]);
  });

  test('changes nothing in the site, except its own file in .cache/', async () => {
    const state = async () => Object.fromEntries(await Promise.all((await files(dir)).map(async (file) => [file, createHash('sha256').update(await readFile(join(dir, file))).digest('hex')])));
    const before = await state();
    await checkPhotos(dir);
    const { '.cache/check.json': own, ...after } = await state();
    expect(own).toBeDefined();
    expect(after).toEqual(before);
  });

  test('--html makes a page in .cache/, grouped by reason, the clearest cases first', async () => {
    await put(`${Y}/e.jpg`, 'softer');
    await addFiles(dir, { [`${X}/e #1 "x".jpg`]: {} });
    await put(`${X}/e #1 "x".jpg`, 'white');
    const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'check', dir, '--html']);
    const lines = stdout.trimEnd().split('\n');
    expect(lines).toEqual([expect.stringMatching(/^5 of 6 photos/), expect.stringMatching(/^file:.*\/\.cache\/check\.html$/)]);
    const page = await readFile(new URL(lines[1]!), 'utf8');
    expect([...page.matchAll(/<h2>([^<]+)/g)].map((match) => match[1])).toEqual(["Maybe remove, because it's too blurry (3)", "Maybe remove, because it's too flat (1)", "Maybe remove, because it's overexposed (1)"]);
    const links = [...page.matchAll(/<a href="([^"]+)" target="_blank"><img src="data:image\/webp;base64,[\w+/=]+"/g)].map((match) => match[1]!);
    expect(links.slice(0, 3).at(-1)).toBe(`../${X}/b.jpg`);
    expect(links.slice(3)).toEqual([`../${X}/a.jpg`, `../${X}/e%20%231%20%22x%22.jpg`]);
    for (const link of links) expect((await readFile(new URL(link, lines[1]))).length).toBeGreaterThan(0);
    expect(page).toContain('e #1 &quot;x&quot;.jpg');
    // Nothing of it gets into the website.
    await build(dir);
    expect((await files(join(dir, 'public'))).filter((file) => file.includes('check'))).toEqual([]);
  });

  test('a photo with two reasons is in both groups, and without photos the page says so', async () => {
    const values = { sharpness: 1, range: 200, light: 255, white: 0.2 };
    const page = async (results: Parameters<typeof writeReport>[2]) => readFile(await writeReport(dir, 'x', results), 'utf8');
    const both = await page([{ file: `${X}/b.jpg`, reasons: ['too blurry', 'overexposed'], values }]);
    expect(both).toMatch(/too blurry \(1\)[\s\S]*also overexposed[\s\S]*overexposed \(1\)[\s\S]*also too blurry/);
    expect(both.match(/sharpness 1\.00 · white 20\.0% · range 200 · lightest 255/g)).toHaveLength(2);
    expect(both).toMatch(/sharpness below 1\.8\.[\s\S]*white above 15%\./);
    const worst = await readFile(await writeReport(dir, 'x', [{ file: `${X}/b.jpg`, reasons: ['too blurry', 'overexposed'], values }], 'worst'), 'utf8');
    expect(worst).toMatch(/sharpness below 1\.5\.[\s\S]*white above 20%\./);
    expect(await page([])).toContain('Nothing to remove.');
  });

  test('--level names more or fewer blurry and overexposed photos, without measuring again', async () => {
    const at = { worst: { sharpness: 1.5, white: 0.2 }, medium: { sharpness: 1.8, white: 0.15 }, mild: { sharpness: 2, white: 0.1 } };
    for (const [level, { sharpness, white }] of Object.entries(at) as [keyof typeof at, { sharpness: number; white: number }][]) {
      expect(reasons({ sharpness, range: 200, light: 255, white }, level)).toEqual([]);
      expect(reasons({ sharpness: sharpness - 0.01, range: 200, light: 255, white: white + 0.01 }, level)).toEqual(['too blurry', 'overexposed']);
      expect(reasons({ sharpness: 3, range: 100, light: 200, white: 0 }, level)).toEqual(['too flat']);
      expect(reasons({ sharpness: 3, range: 50, light: 60, white: 0 }, level)).toEqual(['too dark']);
    }
    const names = async (level?: keyof typeof at) => {
      const { results, measured } = await checkPhotos(dir, join(dir, X), undefined, level);
      return { measured, names: results.map(({ file }) => file.split('/').at(-1)) };
    };
    // b is blurry (about 1.55), c more so (about 1.2), and a is flat.
    expect((await names()).names).toEqual(['c.jpg', 'b.jpg', 'a.jpg']);
    expect(await names('worst')).toEqual({ measured: 0, names: ['c.jpg', 'a.jpg'] });
    expect(await names('mild')).toEqual({ measured: 0, names: ['c.jpg', 'b.jpg', 'a.jpg'] });

    const cli = (...args: string[]) => promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args]);
    expect((await cli('check', join(dir, X), '--level', 'worst')).stdout).toMatch(/^2 of 4 photos/m);
    await expect(cli('check', dir, '--level', 'bad')).rejects.toMatchObject({ code: 1, stderr: '--level must be worst, medium, mild\n' });
    await expect(cli('build', dir, '--level', 'worst')).rejects.toMatchObject({ code: 1, stderr: '--level is only for check\n' });
  });

  test('--html with another command stops before anything is done', async () => {
    await expect(promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'build', dir, '--html'])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('--html is only for check') });
    expect(await files(dir)).not.toContain('public/index.html');
  });

  test('the command prints one line for each photo, and the totals', async () => {
    const cli = async (folder: string) => (await promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'check', join(dir, folder)])).stdout.trimEnd().split('\n');
    expect(await cli(X)).toEqual([
      `${X}/c.jpg: maybe remove this photo, because it's too blurry`,
      `${X}/b.jpg: maybe remove this photo, because it's too blurry`,
      `${X}/a.jpg: maybe remove this photo, because it's too flat`,
      expect.stringMatching(/^3 of 4 photos may be better removed\. .*"check: false"/),
    ]);
    for (const file of ['a', 'b', 'c']) await rm(join(dir, X, `${file}.jpg`));
    expect(await cli(X)).toEqual(['1 photo checked, nothing to remove']);
  });
});
