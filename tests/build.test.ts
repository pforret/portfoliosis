import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { build, checkSize } from '../src/build.ts';
import { showDateTime, summary } from '../src/render/format.ts';
import { photoId } from '../src/scan.ts';
import { answer } from '../src/serve.ts';
import { addFiles, files, makeSite, read, remove, SITE } from './helpers.ts';

const EVENT = 'content/portfolio/2019/chocolate-marathon-brussels';
const OUT = 'portfolio/2019/chocolate-marathon-brussels';
const EVIL = '<script>alert("x")</script>';
const [A, B, C] = ['TP.20190315.2210.0001.jpg', 'TP.20190315.2211.0002.jpg', 'z.jpg'].map(photoId);

const CONTENT = {
  [`${EVENT}/TP.20190315.2210.0001.jpg`]: { tags: { Model: 'X100T', FNumber: 2, ISO: 200, ExposureTime: 0.005, FocalLength: 23, DateTimeOriginal: '2019:03:16 00:38:44', Keywords: ['tango', EVIL] } },
  [`${EVENT}/TP.20190315.2211.0002.jpg`]: { width: 200, height: 300 },
  [`${EVENT}/z.jpg`]: {},
  [`${EVENT}/index.md`]: `---\nsort: name\nlocation: Brussels & more\nphotos:\n  z.jpg: { caption: '${EVIL}' }\n---\nSee [about](/about/) and [me](https://example.com/).\n`,
  'content/portfolio/2018/other/a.jpg': {},
  'content/about.md': '---\ntitle: About me\n---\nHello from [the photos](/portfolio/).',
  'content/static/favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
};

/** Checks every internal link and image in the output with the rules of the preview server. */
async function brokenLinks(dir: string, prefix: string): Promise<string[]> {
  const root = join(dir, 'public');
  const broken: string[] = [];
  let checked = 0;
  for (const file of await files(root)) {
    if (!file.endsWith('.html')) continue;
    const page = await read(dir, file);
    const found = [...page.matchAll(/(?:href|src|data-pswp-src)="([^"]+)"/g)].map((match) => match[1]!);
    for (const set of page.matchAll(/(?:data-pswp-)?srcset="([^"]+)"/g)) found.push(...set[1]!.split(', ').map((part) => part.split(' ')[0]!));
    for (const url of found.filter((url) => url.startsWith('/'))) {
      checked++;
      if ((await answer(root, prefix, url)).status !== 200) broken.push(`${file}: ${url}`);
    }
  }
  expect(checked).toBeGreaterThan(50);
  return broken;
}

describe('a complete site', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await makeSite(CONTENT);
    expect((await build(dir)).warnings).toEqual([]);
  });
  afterAll(() => remove(dir));

  test('has every kind of page at its address', async () => {
    const pages = (await files(join(dir, 'public'))).filter((file) => !file.includes('/img/') && !file.startsWith('assets/'));
    const other = photoId('a.jpg');
    expect(pages).toEqual([
      '.portfoliosis', '404.html', 'about/index.html', 'favicon.svg', 'feed.xml', 'index.html', 'llms.txt', 'locations/brussels-more/index.html', 'locations/index.html', 'robots.txt',
      'portfolio/2018/index.html', `portfolio/2018/other/${other}.html`, 'portfolio/2018/other/index.html',
      ...[A, B, C].map((id) => `${OUT}/${id}.html`), `${OUT}/index.html`,
      'portfolio/2019/index.html', 'portfolio/index.html', 'sitemap.xml',
    ].sort());
    expect(await read(dir, 'sitemap.xml')).toContain(`<loc>https://photos.example.com/${OUT}/${A}</loc>`);
  });

  test('photo pages show the values there are, and no empty fields', async () => {
    const full = await read(dir, `${OUT}/${A}.html`);
    for (const value of ['16 March 2019, 00:38', '<dt>Keywords</dt>', '>Portfolio</a>']) expect(full).toContain(value);
    // Only with `metadata: on` in site.yml.
    expect(full).not.toMatch(/X100T|f\/2|1\/200 s|23 mm|Camera|Lens|ISO/);
    const bare = await read(dir, `${OUT}/${C}.html`);
    expect(bare).not.toMatch(/<dl>|<dt>|undefined|null|NaN/);
    expect(await read(dir, `${OUT}/${B}.html`)).toContain('15 March 2019, 22:11');
  });

  test('photo pages link to the previous and next photo and to the event', async () => {
    const link = (rel: string, id: string) => `<a rel="${rel}" href="/${OUT}/${id}">`;
    const [first, middle, last] = await Promise.all([A, B, C].map((id) => read(dir, `${OUT}/${id}.html`)));
    expect(first).toContain(link('next', B!));
    expect(first).not.toContain('rel="prev"');
    expect(middle).toContain(link('prev', A!));
    expect(middle).toContain(link('next', C!));
    expect(last).toContain(link('prev', B!));
    expect(last).not.toContain('rel="next"');
    for (const page of [first, middle, last]) expect(page).toContain(`class="up" href="/${OUT}/"`);
  });

  test('metadata cannot add HTML to a page', async () => {
    for (const file of (await files(join(dir, 'public'))).filter((name) => name.endsWith('.html'))) {
      expect(await read(dir, file), file).not.toContain('<script>alert');
    }
    expect(await read(dir, `${OUT}/index.html`)).toContain('&lt;script&gt;');
    expect(await read(dir, `${OUT}/index.html`)).toContain('Brussels &amp; more');
  });

  test('captions reach the lightbox as text', async () => {
    const event = await read(dir, `${OUT}/index.html`);
    expect(event).toContain('data-caption="&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"');
    expect(event.match(/data-caption=/g)).toHaveLength(1);
    expect(event).toContain('data-transition="morph" data-seconds="5"');
  });

  test('scripts are only on the pages that use them', async () => {
    const scripts = async (file: string) => [...(await read(dir, file)).matchAll(/<script[^>]* src="\/assets\/([a-z]+)-/g)].map((match) => match[1]);
    expect(await scripts('index.html')).toEqual(['banner']);
    expect(await scripts(`${OUT}/index.html`)).toEqual(['gallery']);
    for (const file of ['about/index.html', `${OUT}/${A}.html`, 'portfolio/index.html']) expect(await scripts(file)).toEqual([]);
    expect((await files(join(dir, 'public/assets'))).filter((file) => file.startsWith('photoswipe-5.4.4/'))).toHaveLength(3);
  });

  test('only pages with a grid let photos fade in, over a placeholder on the frame around them', async () => {
    const head = async (file: string) => (await read(dir, file)).split('</head>')[0]!;
    for (const file of ['index.html', 'portfolio/index.html', 'portfolio/2019/index.html', `${OUT}/index.html`]) expect(await head(file), file).toContain('dataset.fade');
    for (const file of ['about/index.html', '404.html', `${OUT}/${A}.html`]) expect(await head(file), file).not.toContain('dataset.fade');
    for (const file of ['index.html', 'portfolio/index.html', `${OUT}/index.html`, `${OUT}/${A}.html`]) {
      const page = await read(dir, file);
      const photos = page.match(/<img [^>]+>/g)!;
      expect(page.match(/<span class="frame" style="background-image:url\(data:image\/webp;base64,[^)"]+\)"><img /g), file).toHaveLength(photos.length);
      for (const tag of photos) expect(tag).not.toContain('style=');
    }
  });

  test('every page has the script for page transitions, and only event pages mark their cover', async () => {
    const pages = (await files(join(dir, 'public'))).filter((file) => file.endsWith('.html'));
    for (const file of pages) {
      const page = await read(dir, file);
      expect(page.split('</head>')[0]!.match(/addEventListener\('pagereveal'/g), file).toHaveLength(1);
      const count = /^portfolio\/\d+\/[^/]+\/index\.html$/.test(file) ? 1 : 0;
      expect(page.match(/<li style="--r:[^"]+" id="cover" data-cover>/g) ?? [], file).toHaveLength(count);
      expect(page.match(/<link rel="expect" href="#cover" blocking="render">/g) ?? [], file).toHaveLength(count);
    }
  });

  test('all internal links and images exist', async () => {
    expect(await brokenLinks(dir, '')).toEqual([]);
  });

  test('images: reserved space, lazy after the first three, only existing sizes', async () => {
    const tags = (await read(dir, `${OUT}/index.html`)).match(/<img [^>]+>/g)!;
    expect(tags).toHaveLength(3);
    for (const tag of tags) expect(tag).toMatch(/width="\d+" height="\d+" alt="[^"]+"/);
    expect(tags[0]).toMatch(/fetchpriority="high"/);
    expect(tags[0]).toMatch(/-100\.webp 100w, \S+-200\.webp 200w, \S+-300\.webp 300w"/);
    expect(tags[1]).toMatch(/-300\.webp 200w"/);
  });
});

test('with metadata on, photo pages show the camera data there is, and no photo is made again', async () => {
  const dir = await makeSite({ ...CONTENT, [`${EVENT}/TP.20190315.2211.0002.jpg`]: { tags: { ISO: 400, LensModel: 'EF85mm f/1.8 USM' } } });
  try {
    await build(dir);
    await writeFile(join(dir, 'site.yml'), `${SITE}metadata: on\n`);
    expect((await build(dir)).encoded).toBe(0);
    const rows = async (id: string) =>
      [...(await read(dir, `${OUT}/${id}.html`)).matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, value]) => [name, value!.replaceAll('\u00a0', '_')]);
    expect(await rows(A!)).toEqual([
      ['Date', '16 March 2019, 00:38'], ['Camera', 'X100T'], ['Exposure', '23_mm · f/2 · 1/200_s · ISO_200'],
      ['Keywords', expect.stringContaining('tango')],
    ]);
    expect(await rows(B!)).toEqual([['Date', '15 March 2019, 22:11'], ['Lens', 'EF85mm f/1.8 USM'], ['Exposure', 'ISO_400']]);
    expect(await read(dir, `${OUT}/${C}.html`)).not.toContain('<dl>');
    expect(await read(dir, `${OUT}/index.html`)).not.toMatch(/X100T|ISO/);
  } finally {
    await remove(dir);
  }
});

test('the same site below a base path', async () => {
  const dir = await makeSite({ ...CONTENT, 'site.yml': SITE.replace('photos.example.com/', 'user.github.io/repo') + 'theme: { scheme: light }\n' });
  try {
    await build(dir);
    expect(await brokenLinks(dir, '/repo')).toEqual([]);
    const event = await read(dir, `${OUT}/index.html`);
    expect(event).toContain(`<link rel="canonical" href="https://user.github.io/repo/${OUT}/">`);
    expect(event).toContain('<a href="/repo/about/">about</a>');
    expect(event).toContain('data-scheme="light"');
  } finally {
    await remove(dir);
  }
});

test.each([['', 5], ['slideshow: { banner: 2 }', 2], ['slideshow: { banner: 1 }', 1], ['slideshow: { banner: 0 }', 0]])('banner of the newest events: %s', async (setting, expected) => {
  const dir = await makeSite({
    'site.yml': SITE + setting,
    ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`content/portfolio/2019/e${i}/IMG_2019010${i + 1}_120000.jpg`, {}])),
  });
  try {
    await build(dir);
    const home = await read(dir, 'index.html');
    const banner = /<section class="banner"[\s\S]*?<\/section>/.exec(home)?.[0] ?? '';
    expect([...banner.matchAll(/<h2>(.*?)<\/h2>/g)].map((match) => match[1])).toEqual(['E6', 'E5', 'E4', 'E3', 'E2'].slice(0, expected));
    expect(home.match(/fetchpriority="high"/g)).toHaveLength(1);
    expect(home.match(/<img (?![^>]*loading="lazy")/g)).toHaveLength(expected ? 1 : 3);
    expect(banner.includes('<button')).toBe(expected > 1);
    expect(home.includes('<script type="module"')).toBe(expected > 1);
    expect(home.match(/<h2>/g)).toHaveLength(7 + expected);
  } finally {
    await remove(dir);
  }
});

test('an event page marks the chosen cover, and waits for it only when it is one of the first photos', async () => {
  const photo = (i: number) => `p${String(i).padStart(2, '0')}.jpg`;
  const event = (name: string, cover: number) => ({
    [`content/portfolio/2019/${name}/index.md`]: `---\ncover: ${photo(cover)}\n---\n`,
    ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`content/portfolio/2019/${name}/${photo(i + 1)}`, {}])),
  });
  const dir = await makeSite({ 'site.yml': SITE.replace('[100, 200, 400]', '[100]'), ...event('early', 12), ...event('late', 13) });
  try {
    await build(dir);
    for (const [name, cover, waits] of [['early', 12, true], ['late', 13, false]] as const) {
      const page = await read(dir, `portfolio/2019/${name}/index.html`);
      expect([...page.matchAll(/data-cover[^>]*><a href="([^"]+)"/g)].map((match) => match[1])).toEqual([`/portfolio/2019/${name}/${photoId(photo(cover))}`]);
      expect(page.includes('rel="expect"'), name).toBe(waits);
    }
  } finally {
    await remove(dir);
  }
});

describe('featured photos', () => {
  const OLD = 'content/portfolio/2018/other';
  const photos = {
    [`${EVENT}/IMG_20190315_100000.jpg`]: {}, [`${EVENT}/IMG_20190317_100000.jpg`]: {}, [`${EVENT}/plain.jpg`]: {}, [`${EVENT}/undated.jpg`]: {},
    [`${OLD}/IMG_20180101_100000.jpg`]: {}, [`${OLD}/IMG_20180102_100000.jpg`]: {},
  };
  const marked = {
    [`${EVENT}/index.md`]: '---\nphotos:\n  IMG_20190315_100000.jpg: { featured: true, title: First, caption: Hello }\n  IMG_20190317_100000.jpg: { featured: true }\n  undated.jpg: { featured: true }\n---\n',
    [`${OLD}/index.md`]: '---\nphotos:\n  IMG_20180102_100000.jpg: { featured: true }\n---\n',
  };
  const address = (event: string, file: string) => `/${event.replace('content/', '')}/${photoId(file)}`;
  const inOrder = [address(EVENT, 'IMG_20190317_100000.jpg'), address(EVENT, 'IMG_20190315_100000.jpg'), address(OLD, 'IMG_20180102_100000.jpg'), address(EVENT, 'undated.jpg')];
  const dirs: string[] = [];
  const built = async (files: Parameters<typeof makeSite>[0]) => {
    const dir = await makeSite(files);
    dirs.push(dir);
    expect((await build(dir)).warnings).toEqual([]);
    return dir;
  };
  afterAll(() => Promise.all(dirs.map(remove)));

  test('are the home page: one grid for the lightbox, newest first, instead of the events', async () => {
    const dir = await built({ ...photos, ...marked });
    const home = await read(dir, 'index.html');
    expect(home.match(/data-gallery/g)).toHaveLength(1);
    expect(home).not.toContain('class="rows covers"');
    const grid = /<ul class="rows" data-gallery[\s\S]*?<\/ul>/.exec(home)![0];
    expect([...grid.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1])).toEqual(inOrder);
    expect(grid).toContain('data-title="First" data-caption="Hello"');
    expect(home).not.toMatch(/<li[^>]* data-cover|rel="expect"/);
    expect([...home.matchAll(/<script[^>]* src="\/assets\/([a-z]+)-/g)].map((match) => match[1])).toEqual(['banner', 'gallery']);
    expect(home).toMatch(/<link rel="stylesheet" href="\/assets\/photoswipe-[\d.]+\/photoswipe\.css">/);
    // The first photo of the banner is the only one that loads early.
    expect(grid).not.toContain('fetchpriority');
    expect(grid.match(/loading="lazy"/g)).toHaveLength(4);
    expect(await brokenLinks(dir, '')).toEqual([]);
  });

  test('without a banner the first photos of the grid load early', async () => {
    const dir = await built({ ...photos, ...marked, 'site.yml': `${SITE}slideshow: { banner: 0 }\n` });
    const home = await read(dir, 'index.html');
    expect(home.match(/<img [^>]+>/g)![0]).toContain('fetchpriority="high"');
    expect(home.match(/loading="lazy"/g)).toHaveLength(1);
    expect([...home.matchAll(/<script[^>]* src="\/assets\/([a-z]+)-/g)].map((match) => match[1])).toEqual(['gallery']);
  });

  test('change nothing but the home page', async () => {
    const titles = { [`${EVENT}/index.md`]: '---\nphotos:\n  IMG_20190315_100000.jpg: { title: First, caption: Hello }\n---\n' };
    const [withFlags, without] = [await built({ ...photos, ...marked }), await built({ ...photos, ...titles })];
    const pages = (await files(join(without, 'public'))).filter((file) => /\.(html|xml)$/.test(file));
    expect(pages.length).toBeGreaterThan(10);
    expect((await files(join(withFlags, 'public'))).filter((file) => !file.startsWith('assets/'))).toEqual((await files(join(without, 'public'))).filter((file) => !file.startsWith('assets/')));
    for (const file of pages.filter((name) => name !== 'index.html')) expect(await read(withFlags, file), file).toBe(await read(without, file));
    expect(await read(without, 'index.html')).toContain('class="rows covers"');
    expect(await read(without, 'index.html')).not.toContain('data-gallery');
  });
});

test('output of removed content disappears, and nothing else is touched', async () => {
  const dir = await makeSite({ [`${EVENT}/a.jpg`]: {}, 'content/portfolio/2018/other/a.jpg': {} });
  try {
    await build(dir);
    await remove(join(dir, 'content/portfolio/2018'));
    await build(dir);
    expect((await files(join(dir, 'public'))).filter((file) => file.includes('2018'))).toEqual([]);

    await mkdir(join(dir, 'mine'));
    await writeFile(join(dir, 'mine/thesis.txt'), 'precious');
    await expect(build(dir, { out: 'mine' })).rejects.toThrow(/not made by portfoliosis/);
    for (const out of ['.', '..', '../x', 'content', 'content/x', '/tmp/x']) await expect(build(dir, { out }), out).rejects.toThrow(/must be a separate folder/);
    expect(await files(join(dir, 'mine'))).toEqual(['thesis.txt']);

    await addFiles(dir, { 'content/static/index.html': 'mine' });
    await expect(build(dir)).rejects.toThrow(/would replace a generated file/);
  } finally {
    await remove(dir);
  }
});

test.each([
  ['title: x', /"baseUrl" is required/],
  ['baseUrl: https://a.b/', /"title" is required/],
  ['title: x\nbaseUrl: https://a.b/\nimages: { widths: [5000] }', /"images\.widths"/],
])('a mistake in site.yml is explained: %s', async (config, message) => {
  const dir = await makeSite({ 'site.yml': config, [`${EVENT}/a.jpg`]: {} });
  try {
    await expect(build(dir)).rejects.toThrow(message);
  } finally {
    await remove(dir);
  }
});

test('size limits of the hosts', () => {
  const MB = 1024 * 1024;
  const warnings: string[] = [];
  checkSize(700 * MB, 20_000, warnings);
  expect(warnings).toEqual([]);
  checkSize(900 * MB, 20_001, warnings);
  expect(warnings).toEqual([expect.stringContaining('900 MB'), expect.stringContaining('20001 files')]);
});

test('the preview server follows the rules of GitHub Pages', async () => {
  const dir = await makeSite({ [`${EVENT}/a.jpg`]: {}, 'content/about.md': 'x' });
  try {
    await build(dir);
    const root = join(dir, 'public');
    const id = photoId('a.jpg');
    const status = async (path: string, prefix = '') => (await answer(root, prefix, path)).status;
    expect(await status(`/${OUT}/${id}`)).toBe(200);
    expect(await status(`/${OUT}/${id}.html`)).toBe(200);
    expect(await status(`/${OUT}/${id}/`)).toBe(404);
    expect(await answer(root, '', '/about')).toEqual({ status: 301, location: '/about/' });
    expect(await status('/about/')).toBe(200);
    expect(await status('/nothing')).toBe(404);
    expect(await status('/%2e%2e/site.yml')).toBe(404);
    expect(await status('/%')).toBe(404);
    expect(await status('/about/', '/repo')).toBe(404);
    expect(await status('/repo/about/', '/repo')).toBe(200);
  } finally {
    await remove(dir);
  }
});

test('events without a section: their addresses start with the year, and /photos/ shows them all', async () => {
  const dir = await makeSite({ 'content/2026/anna-and-tom/a.jpg': {}, 'content/2025/iceland/b.jpg': {}, 'content/2026/iceland/index.md': 'x', 'content/portfolio/2024/other/a.jpg': {}, 'content/about.md': 'x' });
  try {
    await build(dir);
    expect(await brokenLinks(dir, '')).toEqual([]);
    const pages = (await files(join(dir, 'public'))).filter((file) => file.endsWith('index.html'));
    expect(pages).toEqual(['2025/iceland/index.html', '2025/index.html', '2026/anna-and-tom/index.html', '2026/index.html', 'about/index.html', 'index.html', 'photos/index.html', 'portfolio/2024/index.html', 'portfolio/2024/other/index.html', 'portfolio/index.html']);
    const event = await read(dir, '2026/anna-and-tom/index.html');
    expect(event).toContain('<a href="/photos/" aria-current="true">Photos</a>');
    expect(event).toContain('<a href="/photos/">Photos</a> / <a href="/2026/">2026</a>');
    for (const [file, message] of [['content/photos.md', /same URL/], ['content/2026.md', /same URL/], ['content/photos/2020/x/a.jpg', /same URL/]] as const) {
      await addFiles(dir, { [file]: file.endsWith('.md') ? 'x' : {} });
      await expect(build(dir), file).rejects.toThrow(message);
      await remove(join(dir, file));
      await remove(join(dir, 'content/photos'));
    }
  } finally {
    await remove(dir);
  }
});

test('an original in content/static/ stops the build, also one of a draft, and leaves the website as it was', async () => {
  const dir = await makeSite({ 'content/2026/x/a.jpg': {}, 'content/2026/secret/b.jpg': { colour: '#123456' }, 'content/2026/secret/index.md': '---\ndraft: true\n---\n' });
  try {
    await build(dir);
    const before = await files(join(dir, 'public'));
    await mkdir(join(dir, 'content/static'));
    for (const file of ['x/a.jpg', 'secret/b.jpg']) {
      await copyFile(join(dir, 'content/2026', file), join(dir, 'content/static/header.jpg'));
      await expect(build(dir)).rejects.toThrow(/header\.jpg is an original photo/);
    }
    expect(await files(join(dir, 'public'))).toEqual(before);
  } finally {
    await remove(dir);
  }
});

test('a site of version 0.2 gets instructions', async () => {
  const dir = await makeSite({ 'content/2026/x/a.jpg': {}, 'pages/about.md': 'x', 'static/logo.svg': 'x' });
  try {
    await expect(build(dir)).rejects.toThrow(/pages\/ to content\/, and the folder static\/ to content\/static\//);
  } finally {
    await remove(dir);
  }
});

test('text helpers', () => {
  expect(showDateTime('2017-05-01T00:38:44', 'en')).toBe('1 May 2017, 00:38');
  expect(showDateTime('2017-05-01', 'nl')).toBe('1 mei 2017');
  expect(summary('# Hi\n\nSee [this](/x) **now**.')).toBe('Hi See this now.');
  expect(summary('word '.repeat(60)).length).toBeLessThanOrEqual(161);
});
