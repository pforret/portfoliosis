import { appendFile, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { fix, planFix } from '../src/fix.ts';
import { passwordFor, ROUNDS } from '../src/protect.ts';
import { photoId } from '../src/scan.ts';
import type { Event } from '../src/types.ts';
import { files, makeSite, read, remove, SITE } from './helpers.ts';

const SERIES = 'portfolio/2018/hidden-wedding';
const INDEX = `content/${SERIES}/index.md`;
const [A, B] = ['one.jpg', 'two.jpg'].map(photoId);
const SECRETS = ['Zebra wedding', 'Quokka caption', 'Xylophone text', 'Timbuktu', 'Mali', 'Walrus tag', 'Yodel category', 'one.jpg'];
const index = (value: unknown) => `---
title: Zebra wedding
protected: ${value}
location: Timbuktu, Mali
category: Yodel category
tags: [Walrus tag]
photos:
  one.jpg: { title: Narwhal, caption: Quokka caption, featured: true }
---
Xylophone text
`;
const CONTENT = {
  'site.yml': `${SITE}gear: on\n`,
  'content/portfolio/2019/open/a.jpg': { tags: { Make: 'Canon', Model: 'Canon EOS 5D', DateTimeOriginal: '2019:01:01 12:00:00' } },
  'content/portfolio/2019/open/index.md': '---\nlocation: Ghent, Belgium\ntags: [open]\n---\n',
  [`content/${SERIES}/one.jpg`]: { colour: '#123456', tags: { Make: 'Nikon', Model: 'NIKON D850', DateTimeOriginal: '2018:01:01 12:00:00' } },
  [`content/${SERIES}/two.jpg`]: { width: 200, height: 300 },
  [INDEX]: index(true),
};

function open(password: string, series: string, sealed: Buffer): Buffer {
  const key = pbkdf2Sync(password.replaceAll('-', ''), series, ROUNDS, 32, 'sha256');
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)).setAuthTag(sealed.subarray(-16));
  return Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]);
}
const contentOf = (page: string) => Buffer.from(/data-content>([^<]*)</.exec(page)![1]!, 'base64');
const website = async (dir: string) => new Map(await Promise.all((await files(join(dir, 'public'))).map(async (file) => [file, (await readFile(join(dir, 'public', file))).toString('latin1')] as const)));
const about = (warnings: string[]) => warnings.filter((text) => /password/.test(text));

describe('a protected series', () => {
  let dir: string;
  let result: Awaited<ReturnType<typeof build>>;
  let env: string;
  beforeAll(async () => {
    dir = await makeSite(CONTENT);
    result = await build(dir);
    env = await readFile(join(dir, '.env'), 'utf8');
  });
  afterAll(() => remove(dir));

  test('is made with a password, and a new secret that git ignores', async () => {
    expect(result.warnings).toEqual([]);
    const password = expect.stringMatching(/^([0-9a-hjkmnp-tv-z]{4}-){3}[0-9a-hjkmnp-tv-z]{4}$/);
    const address = `https://photos.example.com/${SERIES}/`;
    expect(result.protected).toEqual([{ title: 'Zebra wedding', path: `/${SERIES}/`, address, password, link: `${address}#${result.protected[0]!.password}` }]);
    expect(env).toMatch(/^PORTFOLIOSIS_SECRET=[\w-]{43}$/m);
    expect((await stat(join(dir, '.env'))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, '.gitignore'), 'utf8')).toBe('.env*\n');
    expect(result.pages).toBe([...(await website(dir)).keys()].filter((file) => file.endsWith('.html') && file !== '404.html').length);
  });

  test('is in no other file, and nothing of it can be read', async () => {
    const secret = /SECRET=(.*)/.exec(env)![1]!;
    const { password } = result.protected[0]!;
    for (const [file, text] of await website(dir)) {
      for (const word of [...SECRETS, 'Narwhal', 'Nikon', 'D850', secret, password, password.replaceAll('-', '')]) expect(text.includes(word), `${word} in ${file}`).toBe(false);
      if (!file.startsWith(SERIES)) expect(text.includes('hidden-wedding'), file).toBe(false);
    }
    const names = [...(await website(dir)).keys()];
    expect(names.filter((file) => file.startsWith(SERIES))).toEqual([`${SERIES}/index.html`, ...[A, B].map((id) => `${SERIES}/${id}.html`), ...[A, B].flatMap((id) => [100, 200, 300].map((edge) => `${SERIES}/img/${id}-${edge}.bin`))].sort());
    expect(names.filter((file) => file.startsWith('portfolio/2018/') && !file.startsWith(SERIES))).toEqual([]);
    expect(names.filter((file) => /flags|\/mali|yodel|walrus/.test(file) && !file.endsWith('/be.svg'))).toEqual([]);
    await expect(sharp(join(dir, 'public', SERIES, `img/${A}-300.bin`)).metadata()).rejects.toThrow();
  });

  test('has a page that says nothing', async () => {
    for (const file of [`${SERIES}/index.html`, `${SERIES}/${A}.html`]) {
      const page = await read(dir, file);
      expect(page).toContain('<meta name="robots" content="noindex">');
      expect(page).toContain('<title>Private · Test</title>');
      expect(page).toContain('<meta property="og:title" content="Private · Test">');
      expect(page).not.toMatch(/og:image|og:description|name="description"|rel="expect"|aria-current|<img/);
      expect(page.indexOf('linkPassword')).toBeLessThan(page.indexOf('<meta name="viewport"'));
    }
  });

  test('opens with the password', async () => {
    const { password, path } = result.protected[0]!;
    const page = JSON.parse(open(password, path, contentOf(await read(dir, `${SERIES}/index.html`))).toString()) as { title: string; main: string };
    expect(page.title).toBe('Zebra wedding · Test');
    for (const word of ['Xylophone text', 'Quokka caption', 'Timbuktu', 'Mali', `/${SERIES}/img/${A}-300.bin 300w`]) expect(page.main).toContain(word);
    // Its year has no page.
    expect(page.main).toContain('<p class="trail"><a href="/portfolio/">Portfolio</a></p>');
    const photo = open(password, path, await readFile(join(dir, 'public', SERIES, `img/${A}-300.bin`)));
    expect((await sharp(photo).metadata()).format).toBe('webp');
    expect(() => open(password.replace(/.$/, (last) => (last === '0' ? '1' : '0')), path, contentOf(page.main || ''))).toThrow();
  });

  test('stays the same when nothing changes, also with all photos made again', async () => {
    const before = await website(dir);
    expect((await build(dir)).protected).toEqual(result.protected);
    expect(await website(dir)).toEqual(before);
    await fix(dir);
    expect(await website(dir)).toEqual(before);
    expect(await readFile(join(dir, '.env'), 'utf8')).toBe(env);
    expect(await readFile(join(dir, '.gitignore'), 'utf8')).toBe('.env*\n');
  });

  test('never uses an IV twice', async () => {
    const all = [...(await website(dir))].flatMap(([file, text]) => (file.endsWith('.bin') ? [Buffer.from(text, 'latin1')] : file.startsWith(SERIES) ? [contentOf(text)] : []));
    expect(new Set(all.map((sealed) => sealed.subarray(0, 12).toString('hex'))).size).toBe(all.length);
    expect(all.length).toBe(9);
  });
});

describe('the password', () => {
  const event = (slug: string, value: true | string = true) => ({ section: 'portfolio', year: '2018', slug, protected: value }) as Event;

  test('follows the secret, the path and the text of protected', () => {
    const made = [passwordFor('s1', event('a')), passwordFor('s2', event('a')), passwordFor('s1', event('b')), passwordFor('s1', event('a', 'v2')), passwordFor('s1', event('a', 'v3'))];
    expect(new Set(made).size).toBe(5);
    expect(passwordFor('s1', event('a'))).toBe(made[0]);
  });

  test('does not follow the address of the site', async () => {
    const dir = await makeSite(CONTENT);
    try {
      const [before] = (await build(dir)).protected;
      await writeFile(join(dir, 'site.yml'), CONTENT['site.yml'].replace('photos.example.com/', 'other.example.org/repo/'));
      const [after] = (await build(dir)).protected;
      expect(after!.password).toBe(before!.password);
      expect(after!.path).toBe(`/repo/${SERIES}/`);
    } finally {
      await remove(dir);
    }
  });
});

describe('the secret', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await makeSite({ ...CONTENT, '.env': 'OTHER=1', '.gitignore': 'node_modules/' });
  });
  afterAll(() => remove(dir));

  test('is not made by fix --dry-run', async () => {
    const before = await files(dir);
    expect((await planFix(dir)).photos).toHaveLength(3);
    expect(await files(dir)).toEqual(before);
  });

  test('is added to an existing .env', async () => {
    expect(about((await build(dir)).warnings)).toEqual([]);
    expect(await readFile(join(dir, '.env'), 'utf8')).toMatch(/^OTHER=1\n#.*\nPORTFOLIOSIS_SECRET=[\w-]{43}\n$/);
    expect(await readFile(join(dir, '.gitignore'), 'utf8')).toBe('node_modules/\n.env*\n');
  });

  test('gives a warning when it is another one, until the website has the new passwords', async () => {
    const [before] = (await build(dir)).protected;
    await rm(join(dir, '.env'));
    const preview = await build(dir, { preview: true });
    expect(about(preview.warnings)).toEqual([expect.stringMatching(/^There was no secret in \.env, so a new one was made\. All protected series get a new password/)]);
    const next = await build(dir);
    expect(about(next.warnings)).toEqual([expect.stringMatching(/^The secret in \.env is not the one/)]);
    expect(next.protected[0]!.password).toBe(preview.protected[0]!.password);
    expect(next.protected[0]!.password).not.toBe(before!.password);
    expect(about((await build(dir)).warnings)).toEqual([]);
  });

  test('may be empty, and then counts as none; a short one gives a warning', async () => {
    await writeFile(join(dir, '.env'), 'PORTFOLIOSIS_SECRET=\n');
    await build(dir);
    expect(await readFile(join(dir, '.env'), 'utf8')).toMatch(/=\n#.*\nPORTFOLIOSIS_SECRET=[\w-]{43}\n$/);
    expect(about((await build(dir)).warnings)).toEqual([]);
    await writeFile(join(dir, '.env'), 'PORTFOLIOSIS_SECRET=tango\n');
    expect(about((await build(dir)).warnings)[0]).toContain('is short');
  });
});

test('a site without protected series gets no secret and no files for it', async () => {
  const dir = await makeSite({ ...CONTENT, [INDEX]: index(false) });
  try {
    const result = await build(dir);
    expect(result.protected).toEqual([]);
    expect((await files(dir)).filter((file) => /^\.(env|gitignore)|\.bin$|unlock/.test(file))).toEqual([]);
    expect(await read(dir, '.portfoliosis')).not.toContain('Secret');
    expect(await read(dir, 'index.html')).toContain('Zebra wedding');
  } finally {
    await remove(dir);
  }
});

test('a site may have only protected series, and one can become protected later', async () => {
  const dir = await makeSite({ [`content/${SERIES}/one.jpg`]: {}, [INDEX]: '---\ntitle: Zebra wedding\n---\n' });
  try {
    await build(dir);
    await writeFile(join(dir, INDEX), '---\ntitle: Zebra wedding\nprotected: v2\n---\n');
    await appendFile(join(dir, 'site.yml'), 'theme: { font: system }\n');
    const { protected: [series] } = await build(dir);
    const all = await website(dir);
    expect([...all.values()].some((text) => text.includes('Zebra'))).toBe(false);
    expect([...all.keys()].filter((file) => /\.(webp|jpg)$|^portfolio\/index/.test(file))).toEqual([]);
    expect(open(series!.password, series!.path, contentOf(await read(dir, `${SERIES}/index.html`))).toString()).not.toContain('class=\\"trail');
  } finally {
    await remove(dir);
  }
});
