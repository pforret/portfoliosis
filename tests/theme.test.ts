import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { build } from '../src/build.ts';
import { googleFont } from '../src/fonts.ts';
import { contrast } from '../src/theme.ts';
import { fakeGoogle, offline } from './google.ts';
import { files, makeSite, read, remove, SITE } from './helpers.ts';

const PHOTO = { 'content/portfolio/2019/gent/a.jpg': {} };
const dirs: string[] = [];
const site = async (config: string, extra: Record<string, string> = {}) => {
  const dir = await makeSite({ ...PHOTO, ...extra, 'site.yml': SITE + config });
  dirs.push(dir);
  return dir;
};
const css = async (dir: string) => read(dir, (await files(join(dir, 'public'))).find((file) => /^assets\/style-.*\.css$/.test(file))!);
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map(remove));
});

describe('one site.yml sets everything', () => {
  test('colours, logo, favicon, own CSS, menu, footer, social icons and head', async () => {
    const dir = await site(`
theme:
  scheme: light
  colors: { accent: "#a00000", background: "#ffffff", text: black, quiet: "rgb(90 90 90)", line: "#ccc" }
  logo: logo.svg
  favicon: /icons/fav.png
  css: extra.css
nav:
  - Photos: /portfolio/
  - Shop: https://shop.example.com/
footer: "© 2011-{year} **Me** · [Home](/)"
social:
  - { icon: fontawesome/brands/instagram, link: "https://www.instagram.com/me" }
  - { icon: envelope, link: "mailto:me@example.com", name: Write me }
  - { icon: own.svg, link: "https://own.example.com" }
  - { name: Flickr, link: "https://flickr.com" }
head: |
  <meta name="google-site-verification" content="abc">
`, { 'content/static/logo.svg': '<svg/>', 'content/static/icons/fav.png': 'x', 'content/static/extra.css': 'body{}', 'content/static/own.svg': '<?xml version="1.0"?><svg id="mine"/>' });
    expect((await build(dir)).warnings).toEqual([]);
    expect(await css(dir)).toMatch(/:root:root {\s+--accent: #a00000;\s+--bg: #ffffff;\s+--text: black;\s+--quiet: rgb\(90 90 90\);\s+--line: #ccc;/);
    const page = await read(dir, 'index.html');
    expect(page).toContain('data-scheme="light"');
    expect(page).toContain('<meta name="theme-color" content="#ffffff">');
    expect(page).toContain('<img src="/logo.svg" alt="Test">');
    expect(page).toContain('<link rel="icon" href="/icons/fav.png">');
    expect(page).toContain('<link rel="stylesheet" href="/extra.css">');
    expect(page).toMatch(/<nav aria-label="Main"><a href="\/portfolio\/">Photos<\/a><a href="https:\/\/shop\.example\.com\/">Shop<\/a><\/nav>/);
    expect(page).toContain(`© 2011-${new Date().getFullYear()} <strong>Me</strong> · <a href="/">Home</a>`);
    expect(page).toMatch(/instagram\.com\/me" rel="me"><svg aria-hidden="true"[^>]*>.*<\/svg><span class="hidden">Instagram<\/span>/s);
    expect(page).toContain('<span class="hidden">Write me</span>');
    expect(page).toContain('<svg aria-hidden="true" focusable="false" id="mine"/>');
    expect(page).toContain('<a href="https://flickr.com" rel="me">Flickr</a>');
    expect(page).toContain('<meta name="google-site-verification" content="abc">');
  });

  test('without optional settings there is a simple footer and no script', async () => {
    const dir = await site('');
    await build(dir);
    const page = await read(dir, 'index.html');
    expect(page).toContain('<p>© Test</p>');
    expect(page).not.toMatch(/<script[^>]* src=|undefined|class="social"/);
  });

  test('analytics only count visits to the real address', async () => {
    const google = await site('analytics: { provider: google, property: G-ABC123 }\n');
    await build(google);
    const page = await read(google, 'portfolio/2019/gent/index.html');
    expect(page).toContain(`<script>if(location.hostname==='photos.example.com'){`);
    expect(page).toContain("gtag('config','G-ABC123')");
    const simple = await site('analytics: { provider: simpleanalytics }\n');
    await build(simple);
    expect(await read(simple, 'index.html')).toContain('scripts.simpleanalyticscdn.com/latest.js');
  });

  test.each([
    ['theme: { scheme: blue }', /"scheme" must be dark or light/],
    ['theme: { spacing: wide }', /"spacing" must be tight or airy or single/],
    ['theme: { colors: { accent: "red;x" } }', /"theme\.colors\.accent" must be a colour/],
    ['theme:\n  colors:\n    accent: #e0785a', /put the colour in quotes/],
    ['theme: { font: { text: "Nunito\'; x" } }', /"theme\.font\.text"/],
    ['theme: { font: Nunito }', /"theme\.font" must be system, .* "text: Nunito"/],
    ['theme: { font: [Nunito] }', /"font" must be a list of/],
    ['theme: { logo: gone.svg }', /theme\.logo: there is no file content\/static\/gone\.svg/],
    ['theme: { font: { text: gone.woff2 } }', /theme\.font\.text: there is no file/],
    ['social: [{ icon: instagram, link: "javascript:x" }]', /must start with/],
    ['social: [{ icon: nosuchicon, link: "https://a.b" }]', /unknown icon "nosuchicon"/],
    ['social: { icon: x }', /"social" must be a list/],
    ['nav: [{ title: x, url: /x/ }]', /"- About: \/about\/"/],
    ['analytics: { provider: google }', /measurement id/],
    ['analytics: { provider: other }', /"provider" must be/],
  ])('a mistake is explained: %s', async (config, message) => {
    await expect(build(await site(config))).rejects.toThrow(message);
  });

  test('unknown settings and poor contrast give a warning', async () => {
    const { warnings } = await build(await site('colour: red\ntheme:\n  fonts: x\n  colors: { accent: "#333333", primary: red }\n'));
    expect(warnings.join('\n')).toMatch(/unknown setting "colour"/);
    expect(warnings.join('\n')).toMatch(/unknown setting "theme\.fonts"/);
    expect(warnings.join('\n')).toMatch(/unknown setting "theme\.colors\.primary"/);
    expect(warnings.join('\n')).toMatch(/accent is hard to read/);
    expect(contrast('#000', '#ffffff')).toBeCloseTo(21);
  });
});

describe('spacing', () => {
  const content = { 'content/portfolio/2019/gent/index.md': '---\nphotos:\n  a.jpg: { featured: true }\n---\n', 'content/about.md': 'x' };
  const PAGES = ['index.html', 'about/index.html', 'portfolio/index.html', 'portfolio/2019/gent/index.html'];
  const built = async (config: string) => {
    const dir = await site(config, content);
    expect((await build(dir)).warnings).toEqual([]);
    return Object.fromEntries(await Promise.all(PAGES.map(async (file) => [file, await read(dir, file)] as const))) as Record<string, string>;
  };
  const items = (page: string) => page.match(/<li style="--r[^>]*>[\s\S]*?<\/li>/g)!.join('');

  test('tight is the default and leaves no trace', async () => {
    const pages = await built('');
    expect(await built('theme: { spacing: tight }\n')).toEqual(pages);
    for (const page of Object.values(pages)) expect(page).not.toMatch(/data-spacing|<li style="[^"]*--w/);
  });

  test.each(['airy', 'single'])('%s is on every page, and only single changes the photos', async (spacing) => {
    const pages = await built(`theme: { spacing: ${spacing} }\n`);
    for (const page of Object.values(pages)) expect(page).toContain(`<html lang="en" data-scheme="dark" data-spacing="${spacing}">`);
    for (const file of ['index.html', 'portfolio/2019/gent/index.html']) {
      if (spacing === 'single') {
        expect(items(pages[file]!), file).toContain('<li style="--r:1.5;--w:300px">');
        expect(items(pages[file]!), file).toContain('sizes="min(100vw, calc(86vh * 1.5))"');
      } else expect(items(pages[file]!), file).not.toMatch(/--w|86vh/);
    }
    expect(items(pages['portfolio/index.html']!)).toContain('sizes="(max-width: 640px) 100vw, min(');
    expect(items(pages['portfolio/index.html']!)).not.toMatch(/--w|86vh/);
  });
});

describe('fonts', () => {
  const FONTS = /--(font-[a-z]+): ([^;]+);/g;
  /** The variables in the block that prepareTheme() adds, and the names of the published files. */
  const built = async (config: string) => {
    const dir = await site(config);
    expect((await build(dir)).warnings).toEqual([]);
    const own = (await css(dir)).split(':root:root')[1] ?? '';
    const families = (await files(join(dir, 'public'))).filter((file) => file.endsWith('.woff2')).map((file) => /fonts\/(.+)-\d/.exec(file)![1]!);
    return { page: await read(dir, 'index.html'), css: await css(dir), variables: Object.fromEntries([...own.matchAll(FONTS)].map(([, name, value]) => [name, value])), families: [...new Set(families)] };
  };
  const GARAMOND = "'EB Garamond', 'EB Garamond stand-in', Georgia, serif";

  test('the default pair is published by the site itself, and labels are in the heading font', async () => {
    const { page, css, variables, families } = await built('');
    // Scaled to the width of the real font, so that nothing moves when it arrives.
    expect(css.match(/'Jost stand-in'; src: local\('Arial'\).*size-adjust: 93%/g)).toHaveLength(1);
    expect(variables).toEqual({ 'font-text': GARAMOND, 'font-heading': "'Jost', 'Jost stand-in', system-ui, sans-serif", 'font-label': 'var(--font-heading)' });
    expect(families).toEqual(['eb-garamond', 'jost']);
    expect(page.match(/<link rel="preload"[^>]+>/g)).toEqual(['eb-garamond', 'jost'].map((name) => `<link rel="preload" href="/assets/fonts/${name}-2.woff2" as="font" type="font/woff2" crossorigin>`));
  });

  test('system is the fonts of the device, without a download', async () => {
    const get = vi.spyOn(globalThis, 'fetch');
    const { page, css, families } = await built('theme: { font: system }\n');
    expect(get).not.toHaveBeenCalled();
    expect(families).toEqual([]);
    expect(page).not.toContain('rel="preload"');
    expect(css).not.toMatch(/:root:root|@font-face/);
  });

  test.each([
    ['text: Nunito', { 'font-text': "'Nunito', system-ui, sans-serif" }],
    ['heading: Nunito', { 'font-text': GARAMOND, 'font-heading': "'Nunito', system-ui, sans-serif" }],
    ['text: Nunito, heading: Abril Fatface', { 'font-text': "'Nunito', system-ui, sans-serif", 'font-heading': "'Abril Fatface', system-ui, sans-serif" }],
  ])('own fonts, with labels in the text font: %s', async (font, variables) => {
    expect((await built(`theme: { font: { ${font} } }\n`)).variables).toEqual(variables);
  });

  test('without internet the default fonts stop the build, and the message has both solutions', async () => {
    const dir = await site('');
    vi.spyOn(globalThis, 'fetch').mockImplementation(offline);
    await expect(build(dir)).rejects.toThrow(/"EB Garamond"[\s\S]*needs internet access once[\s\S]*font: system/);
    expect(await files(dir)).not.toContainEqual(expect.stringMatching(/fonts|public/));
    await writeFile(join(dir, 'site.yml'), `${SITE}theme: { font: { text: Nunito } }\n`);
    await expect(build(dir)).rejects.toThrow(/"Nunito".*in \.cache\/\.$/);
  });

  test('an answer without files is asked once more, a wrong name is not', async () => {
    const dir = await site('');
    const calls: string[] = [];
    const google = fakeGoogle(calls);
    const late = (async (input: string) => (calls.length ? google(input) : (calls.push(input), new Response('/* nothing */')))) as unknown as typeof fetch;
    expect((await googleFont('Nunito', join(dir, '.cache'), late)).faces).toHaveLength(4);
    expect(calls).toHaveLength(4);
    calls.length = 0;
    await expect(googleFont('No Such Font', join(dir, '.cache'), google)).rejects.toThrow('no font');
    expect(calls).toHaveLength(1);
    await expect(googleFont('Lora', join(dir, '.cache'), (async () => new Response('')) as unknown as typeof fetch)).rejects.toThrow('no usable files');
  });

  test('a Google font is downloaded once and published by the site itself', async () => {
    const dir = await site('theme: { font: { text: Nunito } }\n');
    const calls: string[] = [];
    await googleFont('Nunito', join(dir, '.cache'), fakeGoogle(calls));
    expect(calls).toHaveLength(3);
    await googleFont('Nunito', join(dir, '.cache'), fakeGoogle(calls));
    expect(calls).toHaveLength(3);

    await build(dir);
    const output = await files(join(dir, 'public'));
    expect(output.filter((file) => file.endsWith('.woff2'))).toEqual(['assets/fonts/nunito-1.woff2', 'assets/fonts/nunito-2.woff2']);
    expect(await readFile(join(dir, 'public/assets/fonts/nunito-2.woff2'), 'utf8')).toContain('/latin.woff2');
    expect(await css(dir)).toContain("--font-text: 'Nunito', system-ui, sans-serif;");
    expect(await css(dir)).toMatch(/font-weight: 700; font-display: swap; src: url\('fonts\/nunito-2\.woff2'\) format\('woff2'\); unicode-range: U\+0000-00FF;/);
    expect(await read(dir, 'index.html')).toContain('<link rel="preload" href="/assets/fonts/nunito-2.woff2" as="font" type="font/woff2" crossorigin>');
    for (const file of output.filter((name) => /\.(html|css)$/.test(name))) expect(await read(dir, file), file).not.toMatch(/googleapis|gstatic/);
  });

  test('a font file of the user', async () => {
    const dir = await site('theme: { font: { heading: fonts/mine.woff2 } }\n', { 'content/static/fonts/mine.woff2': 'x' });
    await build(dir);
    expect(await css(dir)).toContain("src: url('../fonts/mine.woff2')");
    expect(await css(dir)).toContain("--font-heading: 'site-heading'");
  });

  test('a wrong name and no internet are explained, and leave nothing in the cache', async () => {
    const dir = await site('');
    await expect(googleFont('No Such Font', join(dir, '.cache'), fakeGoogle())).rejects.toThrow(/no font "No Such Font"/);
    await expect(googleFont('Nunito', join(dir, '.cache'), offline)).rejects.toThrow(/needs internet access once/);
    expect(await files(dir)).not.toContainEqual(expect.stringContaining('.cache'));
  });
});
