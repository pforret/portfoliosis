import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import { feed } from './feed.ts';
import { copyFlags } from './countries.ts';
import { drawingFont } from './fonts.ts';
import { makeGear } from './gear.ts';
import { clearImages, makeImages, pool } from './images.ts';
import { makeInventory } from './inventory.ts';
import { llms } from './llms.ts';
import { newestFirst } from './render/format.ts';
import type { Context } from './render/layout.ts';
import { escape } from './render/html.ts';
import type { Progress } from './progress.ts';
import { prepareTheme } from './theme.ts';
import { eventPage, gearPage, groupPage, homePage, inventoryPage, notFoundPage, photoPage, sectionPage, textPage, yearPage } from './render/pages.ts';
import { robots } from './robots.ts';
import { makeSheets } from './sheet.ts';
import { IMAGE, scanContent, scanPages, STATIC } from './scan.ts';
import { SiteError, type Site } from './types.ts';
import { loadFont, markFont, markFor } from './watermark.ts';
import { makeUrls, outputFile, paths } from './urls.ts';

/** Written into every output folder; a folder without it was not made by us and is never cleared. */
export const MARKER = '.portfoliosis';
export const ASSETS = join(import.meta.dirname, '..', 'assets');
const MB = 1024 * 1024;

export const PREVIEW = join('.cache', 'preview');

/** `preview` builds for `serve`, in .cache/, so that public/ only changes with a real build. `fresh` makes all photos again. */
export type BuildOptions = { configFile?: string; out?: string; preview?: boolean; fresh?: boolean; progress?: (progress: Progress) => void };
export type BuildResult = { outDir: string; pages: number; photos: number; encoded: number; bytes: number; warnings: string[] };

/** Everything that a build reads before it writes something. `texts`, by path, are read in place of those index.md files. */
export async function readSite(siteDir: string, { configFile, out = 'public', preview = false }: BuildOptions, texts?: Map<string, string>) {
  const { config, warnings } = await loadConfig(siteDir, configFile);
  const outDir = await checkOutDir(siteDir, preview ? PREVIEW : out, preview);
  await checkLayout(siteDir);
  const originals = await findOriginals(siteDir);

  const sections = await scanContent(siteDir, warnings, texts, config.lang);
  const pages = await scanPages(siteDir, sections, warnings);
  const base = { config, sections, pages, inventory: makeInventory({ config, sections, pages, warnings }), warnings };
  const gear = makeGear(base);
  const site: Site = { ...base, ...(gear && { gear }) };
  const events = sections.flatMap((section) => section.years.flatMap((year) => year.events));
  const photos = events.flatMap((event) => event.photos.map((photo) => ({ photo, mark: markFor(config, event, photo) })));
  if (!photos.length) throw new SiteError(`No photos found; put them in ${join(siteDir, 'content', '2019', 'name-of-series')}`);
  return { site, outDir, originals, photos };
}

export async function build(siteDir: string, options: BuildOptions = {}): Promise<BuildResult> {
  const { progress, fresh = false } = options;
  progress?.({ step: 'read' });
  const { site, outDir, originals, photos } = await readSite(siteDir, options);
  const { config, sections, pages, warnings } = site;

  const font = markFont(config);
  if (font && photos.some(({ mark }) => mark)) {
    const italic = config.watermark?.italic;
    await loadFont(font, await drawingFont(font, join(siteDir, '.cache'), italic), italic);
  }

  // Not earlier: a mistake in the settings or content must not cost the cache.
  if (fresh) await clearImages(join(siteDir, '.cache'));

  let encoded = 0;
  let done = 0;
  progress?.({ step: 'photos', done, total: photos.length, made: encoded });
  await pool(photos, async ({ photo, mark }) => {
    const made = await makeImages(photo.source, join(siteDir, '.cache'), config.images, mark);
    photo.images = made.images;
    if (made.encoded) encoded++;
    done++;
    progress?.({ step: 'photos', done, total: photos.length, made: encoded, file: relative(join(siteDir, 'content'), photo.source), sizes: made.images.variants.map(({ longEdge }) => longEdge) });
  });
  progress?.({ step: 'pages' });

  const texts = new Map<string, string>();
  const copies = new Map<string, string>();
  const staticDir = join(siteDir, 'content', STATIC);
  for (const file of await walk(staticDir)) copies.set(file, join(staticDir, file));
  await refuseOriginals(originals, staticDir, [...copies.keys()]);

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
  const flags = await copyFlags(newestFirst(site).flatMap(({ country }) => country ?? []), copies);
  const found = ['favicon.svg', 'favicon.png', 'favicon.ico'].find((file) => copies.has(file));
  const favicon = config.theme.favicon ?? (found && `/${found}`);
  const urls = makeUrls(config.baseUrl);
  const sheets = await makeSheets(site, join(siteDir, '.cache'), theme.background);
  for (const { file, hash } of sheets.values()) copies.set(outputFile(paths.sheet(hash)), file);
  const context: Context = { site, urls, cssPath, scriptPaths, lightbox, flags, sheets, preload: theme.preload, icons: theme.icons, background: theme.background, ...(favicon && { favicon }) };

  const add = (path: string, content: string) => {
    const file = outputFile(path);
    if (copies.has(file)) throw new SiteError(`content/static/${file} would replace a generated file`);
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
  for (const { kind, groups } of site.inventory) {
    addPage(paths.inventory(kind), inventoryPage(context, kind, groups));
    for (const group of groups) addPage(paths.group(group), groupPage(context, group));
  }
  if (site.gear) addPage(paths.gear, gearPage(context, site.gear));
  for (const page of pages) addPage(paths.page(page.slug), textPage(context, page));

  add('/404.html', notFoundPage(context));
  add(cssPath, css);
  add(scriptPaths.gallery, scripts.gallery);
  add(scriptPaths.banner, scripts.banner);
  add(paths.sitemap, `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${listed.map((path) => `<url><loc>${escape(urls.absolute(path))}</loc></url>`).join('\n')}
</urlset>
`);
  add(paths.feed, await feed(site, urls));
  // Existing sites may have their own in content/static/.
  const robotsText = robots(config, urls);
  if (robotsText && !copies.has(outputFile(paths.robots))) add(paths.robots, robotsText);
  if (!copies.has(outputFile(paths.llms))) add(paths.llms, llms(site, urls));
  texts.set(MARKER, 'Generated by portfoliosis. Everything in this folder is replaced by the next build.\n');

  await writeOutput(outDir, texts, copies);
  const sizes = await Promise.all((await walk(outDir)).map((file) => stat(join(outDir, file))));
  const bytes = sizes.reduce((sum, { size }) => sum + size, 0);
  checkSize(bytes, sizes.length, warnings);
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

/** The website is kept in git, and hosts have limits too. */
export function checkSize(bytes: number, files: number, warnings: string[]): void {
  if (bytes > 800 * MB) warnings.push(`The website is ${Math.round(bytes / MB)} MB. GitHub advises at most 1 GB for a repository, and GitHub Pages allows no more. Lower images.quality or images.widths in site.yml, or split the site.`);
  if (files > 20_000) warnings.push(`The website has ${files} files; the free plan of Cloudflare allows 20000.`);
}

/** Until version 0.2 these folders were next to site.yml. */
export async function checkLayout(siteDir: string): Promise<void> {
  const names = (await readdir(siteDir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const moves = [
    ...(names.includes('pages') ? ['the files of pages/ to content/'] : []),
    ...(names.includes('static') ? ['the folder static/ to content/static/'] : []),
  ];
  if (moves.length) throw new SiteError(`Everything of a site is now in content/. In ${siteDir}, move ${moves.join(', and ')}.`);
}

/** All photos in content/, also of drafts and hidden ones, by size. */
async function findOriginals(siteDir: string): Promise<Map<number, string[]>> {
  const originals = new Map<number, string[]>();
  for (const file of await walk(join(siteDir, 'content'))) {
    if (!IMAGE.test(file) || file.startsWith(`${STATIC}/`)) continue;
    const source = join(siteDir, 'content', file);
    const { size } = await stat(source);
    originals.set(size, [...(originals.get(size) ?? []), source]);
  }
  return originals;
}

/** Files in content/static/ are published as they are, so with all metadata of a photo. */
async function refuseOriginals(originals: Map<number, string[]>, staticDir: string, files: string[]): Promise<void> {
  for (const file of files) {
    const path = join(staticDir, file);
    // Only files of the same size can be equal, so nearly nothing has to be read.
    for (const source of originals.get((await stat(path)).size) ?? []) {
      if ((await readFile(path)).equals(await readFile(source))) throw new SiteError(`content/static/${file} is an original photo, and would be published with all its metadata. Remove it from content/static/.`);
    }
  }
}

async function checkOutDir(siteDir: string, out: string, preview: boolean): Promise<string> {
  const outDir = resolve(siteDir, out);
  const inside = relative(resolve(siteDir), outDir);
  if (!inside || isAbsolute(inside) || inside.split(sep)[0] === '..' || (!preview && ['content', '.cache', '.git', 'node_modules'].includes(inside.split(sep)[0]!))) {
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
