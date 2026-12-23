import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import { feed } from './feed.ts';
import { makeImages, pool } from './images.ts';
import type { Context } from './render/layout.ts';
import { escape } from './render/html.ts';
import { prepareTheme } from './theme.ts';
import { eventPage, homePage, notFoundPage, photoPage, sectionPage, textPage, yearPage } from './render/pages.ts';
import { scanContent, scanPages } from './scan.ts';
import { SiteError, type Site } from './types.ts';
import { makeUrls, outputFile, paths } from './urls.ts';

/** Written into every output folder; a folder without it was not made by us and is never cleared. */
export const MARKER = '.portfoliosis';
const ASSETS = join(import.meta.dirname, '..', 'assets');
const MB = 1024 * 1024;

export type BuildOptions = { configFile?: string; out?: string };
export type BuildResult = { outDir: string; pages: number; photos: number; encoded: number; bytes: number; warnings: string[] };

export async function build(siteDir: string, { configFile, out = 'dist' }: BuildOptions = {}): Promise<BuildResult> {
  const { config, warnings } = await loadConfig(siteDir, configFile);
  const outDir = await checkOutDir(siteDir, out);

  const sections = await scanContent(siteDir, warnings);
  const pages = await scanPages(siteDir, sections, warnings);
  const site: Site = { config, sections, pages, warnings };
  const events = sections.flatMap((section) => section.years.flatMap((year) => year.events));
  const photos = events.flatMap((event) => event.photos);
  if (!photos.length) throw new SiteError(`No photos found; put them in ${join(siteDir, 'content', 'portfolio', '2019', 'name-of-event')}`);

  let encoded = 0;
  await pool(photos, async (photo) => {
    const made = await makeImages(photo.source, join(siteDir, '.cache'), config.images);
    photo.images = made.images;
    if (made.encoded) encoded++;
  });

  const texts = new Map<string, string>();
  const copies = new Map<string, string>();
  for (const file of await walk(join(siteDir, 'static'))) copies.set(file, join(siteDir, 'static', file));

  const theme = await prepareTheme(config, siteDir, copies);
  warnings.push(...theme.warnings);
  for (const [file, source] of theme.fontFiles) copies.set(file, source);
  const css = (await readFile(join(ASSETS, 'style.css'), 'utf8')) + theme.css;
  // A hash in the name makes browsers fetch a new version at once.
  const hashed = (name: string, extension: string, text: string) => `/assets/${name}-${createHash('sha256').update(text).digest('hex').slice(0, 8)}.${extension}`;
  const cssPath = hashed('style', 'css', css);
  const scripts = { gallery: await readFile(join(ASSETS, 'gallery.js'), 'utf8'), banner: await readFile(join(ASSETS, 'banner.js'), 'utf8') };
  const scriptPaths = { gallery: hashed('gallery', 'js', scripts.gallery), banner: hashed('banner', 'js', scripts.banner) };
  const lightbox = await copyLightbox(copies);
  const found = ['favicon.svg', 'favicon.png', 'favicon.ico'].find((file) => copies.has(file));
  const favicon = config.theme.favicon ?? (found && `/${found}`);
  const urls = makeUrls(config.baseUrl);
  const context: Context = { site, urls, cssPath, scriptPaths, lightbox, preload: theme.preload, icons: theme.icons, background: theme.background, ...(favicon && { favicon }) };

  const add = (path: string, content: string) => {
    const file = outputFile(path);
    if (copies.has(file)) throw new SiteError(`static/${file} would replace a generated file`);
    texts.set(file, content);
  };
  const listed: string[] = [];
  const addPage = (path: string, content: string) => {
    add(path, content);
    listed.push(path);
  };

  addPage(paths.home, homePage(context));
  for (const section of sections) {
    addPage(paths.section(section), sectionPage(context, section));
    for (const { year, events: ofYear } of section.years) {
      addPage(paths.year(section.slug, year), yearPage(context, section, year, ofYear));
      for (const event of ofYear) {
        addPage(paths.event(event), eventPage(context, section, event));
        event.photos.forEach((photo, i) => {
          addPage(paths.photo(event, photo), photoPage(context, section, event, i));
          const { variants, preview } = photo.images!;
          for (const variant of variants) copies.set(outputFile(paths.variant(event, photo, variant)), variant.file);
          copies.set(outputFile(paths.preview(event, photo)), preview.file);
        });
      }
    }
  }
  for (const page of pages) addPage(paths.page(page.slug), textPage(context, page));

  add('/404.html', notFoundPage(context));
  add(cssPath, css);
  add(scriptPaths.gallery, scripts.gallery);
  add(scriptPaths.banner, scripts.banner);
  add('/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${listed.map((path) => `<url><loc>${escape(urls.absolute(path))}</loc></url>`).join('\n')}
</urlset>
`);
  add(paths.feed, await feed(site, urls));
  texts.set('.nojekyll', '');
  texts.set(MARKER, 'Generated by portfoliosis. Everything in this folder is replaced by the next build.\n');
  if (!urls.prefix && urls.host.includes('.') && !urls.host.endsWith('.github.io')) texts.set('CNAME', `${urls.host}\n`);

  await writeOutput(outDir, texts, copies);
  const bytes = (await Promise.all((await walk(outDir)).map((file) => stat(join(outDir, file))))).reduce((sum, { size }) => sum + size, 0);
  checkSize(bytes, warnings);
  return { outDir, pages: listed.length, photos: photos.length, encoded, bytes, warnings };
}

/** Adds the files of PhotoSwipe, and returns their folder; the version in its name makes browsers fetch new ones. */
async function copyLightbox(copies: Map<string, string>): Promise<string> {
  const dist = dirname(fileURLToPath(import.meta.resolve('photoswipe')));
  const { version } = JSON.parse(await readFile(join(dist, '..', 'package.json'), 'utf8')) as { version: string };
  const folder = `assets/photoswipe-${version}/`;
  for (const file of ['photoswipe.esm.min.js', 'photoswipe-lightbox.esm.min.js', 'photoswipe.css']) copies.set(folder + file, join(dist, file));
  return `/${folder}`;
}

/** GitHub Pages publishes at most 1 GB. */
export function checkSize(bytes: number, warnings: string[]): void {
  const size = `The site is ${Math.round(bytes / MB)} MB; GitHub Pages allows 1024 MB.`;
  if (bytes > 1024 * MB) throw new SiteError(`${size} Lower images.quality or images.widths in site.yml, or split the site.`);
  if (bytes > 800 * MB) warnings.push(size);
}

async function checkOutDir(siteDir: string, out: string): Promise<string> {
  const outDir = resolve(siteDir, out);
  const inside = relative(resolve(siteDir), outDir);
  if (!inside || isAbsolute(inside) || inside.split(sep)[0] === '..' || ['content', 'pages', 'static', '.cache'].includes(inside.split(sep)[0]!)) {
    throw new SiteError(`The output folder "${out}" must be a separate folder inside the site folder`);
  }
  const existing = await readdir(outDir).catch((error: NodeJS.ErrnoException): string[] => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  if (existing.length && !existing.includes(MARKER)) {
    throw new SiteError(`${outDir} has files that were not made by portfoliosis. Move them away, or choose another folder with --out.`);
  }
  return outDir;
}

/** All files below a folder, as paths relative to it. */
export async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
}

async function writeOutput(outDir: string, texts: Map<string, string>, copies: Map<string, string>): Promise<void> {
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, MARKER), texts.get(MARKER) ?? '');
  for (const file of await walk(outDir)) {
    if (!texts.has(file) && !copies.has(file)) await rm(join(outDir, file));
  }
  await removeEmptyFolders(outDir);
  const folders = new Set([...texts.keys(), ...copies.keys()].map((file) => dirname(join(outDir, file))));
  for (const folder of folders) await mkdir(folder, { recursive: true });
  await pool([...texts], ([file, content]) => writeFile(join(outDir, file), content));
  await pool([...copies], ([file, source]) => copyFile(source, join(outDir, file), constants.COPYFILE_FICLONE));
}

async function removeEmptyFolders(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const child = join(dir, entry.name);
    await removeEmptyFolders(child);
    if (!(await readdir(child)).length) await rmdir(child);
  }
}
