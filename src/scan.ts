import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, parse as parsePath, relative } from 'node:path';
import { loadCountries, type Countries } from './countries.ts';
import { localDate, readMetadata, type FileMeta } from './metadata.ts';
import { fieldReader, parseFrontMatter, slugify, titleCase, type Fields } from './text.ts';
import { ALL } from './urls.ts';
import { SiteError, type Country, type Event, type Page, type Photo, type PhotoMeta, type Section } from './types.ts';

export const IMAGE = /\.(jpe?g|png|tiff?|webp)$/i;
const YEAR = /^\d{4}$/;
/** In content/, but copied to the root of the website as it is. */
export const STATIC = 'static';
const EVENT_KEYS = ['title', 'date', 'location', 'country', 'category', 'tags', 'description', 'cover', 'sort', 'draft', 'protected', 'watermark', 'gear', 'check', 'photos'];
const PHOTO_KEYS = ['title', 'caption', 'alt', 'id', 'date', 'hidden', 'featured', 'watermark', 'gear', 'check'];
/** Without letters that look like others. */
export const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz';

/**
 * The short id in a photo's URL. Published links depend on this recipe: never change it.
 * It uses the name only, so that exporting a photo again or adding others does not change its address.
 */
export function photoId(file: string): string {
  const digest = createHash('sha256').update(parsePath(file).name.normalize('NFC').toLowerCase()).digest();
  let bits = digest.readUInt32BE(0);
  let id = '';
  for (let i = 0; i < 5; i++) {
    id += CROCKFORD[bits >>> 27];
    bits = (bits << 5) >>> 0;
  }
  return id;
}

export async function list(dir: string, kind: 'dirs' | 'files'): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries
    .filter((entry) => !entry.name.startsWith('.') && (kind === 'dirs' ? entry.isDirectory() : entry.isFile()))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function claim(taken: Map<string, string>, key: string, owner: string, message: (other: string) => string): void {
  const other = taken.get(key);
  if (other !== undefined) throw new SiteError(message(other));
  taken.set(key, owner);
}

function slugOf(name: string, where: string): string {
  const slug = slugify(name);
  if (!slug) throw new SiteError(`${where}: the name "${name}" has no letters or digits to make a URL from`);
  return slug;
}

type Draft = {
  dir: string;
  where: string;
  section: string;
  year: string;
  slug: string;
  name: string;
  data: Fields;
  body: string;
  files: { file: string; source: string; settings: Fields }[];
};

async function readDraft(siteDir: string, section: string, year: string, name: string, dir: string, warnings: string[], texts?: Map<string, string>): Promise<Draft | undefined> {
  const where = relative(siteDir, dir);
  const indexFile = (await list(dir, 'files')).find((file) => file.toLowerCase() === 'index.md');
  const { data, body } = indexFile
    ? parseFrontMatter(texts?.get(join(dir, indexFile)) ?? (await readFile(join(dir, indexFile), 'utf8')), `${where}/${indexFile}`)
    : { data: {}, body: '' };
  const read = fieldReader(data, `${where}/index.md`);
  for (const key of read.unknownKeys(EVENT_KEYS)) warnings.push(`${where}/index.md: unknown setting "${key}"`);
  if (read.flag('draft')) return undefined;

  const names = (await list(dir, 'files')).filter((file) => IMAGE.test(file));
  const settings = new Map<string, Fields>();
  for (const [key, value] of Object.entries(read.map('photos'))) {
    const file = names.find((candidate) => candidate.toLowerCase() === key.toLowerCase());
    if (!file) {
      warnings.push(`${where}/index.md: photo "${key}" does not exist`);
      continue;
    }
    if (value !== null && (typeof value !== 'object' || Array.isArray(value))) {
      throw new SiteError(`${where}/index.md: photo "${key}" must have settings such as { caption: ... }`);
    }
    const photo = (value ?? {}) as Fields;
    for (const unknown of fieldReader(photo, where).unknownKeys(PHOTO_KEYS)) {
      warnings.push(`${where}/index.md: photo "${key}" has an unknown setting "${unknown}"`);
    }
    settings.set(file, photo);
  }
  const files = names
    .map((file) => ({ file, source: join(dir, file), settings: settings.get(file) ?? {} }))
    .filter(({ file, settings: photo }) => !fieldReader(photo, `${where}/index.md: ${file}`).flag('hidden'));
  if (!files.length) {
    const deeper = !names.length && (await list(dir, 'dirs')).length > 0;
    warnings.push(`${where}: no photos, skipped${deeper ? '; photos in folders below it are not used' : ''}`);
    return undefined;
  }
  return { dir, where, section, year, slug: slugOf(name, where), name, data, body, files };
}

function buildPhotos(draft: Draft, metadata: Map<string, FileMeta>): Photo[] {
  const ids = new Map<string, string>();
  // A title that several photos share is the name of the event, not of the photo.
  const titles = draft.files.map(({ source }) => metadata.get(source)?.title);
  const isShared = (title?: string) => title !== undefined && titles.indexOf(title) !== titles.lastIndexOf(title);
  const ofEvent = fieldReader(draft.data, `${draft.where}/index.md`);
  const [marked, counted] = [ofEvent.flag('watermark', true), ofEvent.flag('gear', true)];
  return draft.files.map(({ file, source, settings }) => {
    const where = `${draft.where}/index.md: photo "${file}"`;
    const read = fieldReader(settings, where);
    const id = read.text('id') ?? photoId(file);
    if (!/^[a-z0-9-]+$/.test(id) || id === 'index') throw new SiteError(`${where}: id "${id}" may only have a-z, 0-9 and -, and cannot be "index"`);
    claim(ids, id, file, (other) =>
      `${draft.where}: "${other}" and "${file}" get the same URL (${id}). Give one of them its own "id:" under "photos:" in index.md.`);
    const dateText = read.text('date');
    const date = localDate(dateText);
    if (dateText && !date) throw new SiteError(`${where}: date "${dateText}" must look like 2019-03-15 or 2019-03-15T22:10`);
    const [title, caption, alt] = [read.text('title'), read.text('caption'), read.text('alt')];
    const { title: ownTitle, gear, ...stored }: PhotoMeta & Partial<FileMeta> = metadata.get(source) ?? { keywords: [] };
    const meta: PhotoMeta = {
      ...stored,
      ...(ownTitle && !isShared(ownTitle) && { title: ownTitle }),
      ...(date && { date }),
      ...(title && { title }),
      ...(caption && { caption }),
    };
    return { id, file, source, meta, ...(alt && { alt }), ...(read.flag('featured') && { featured: true as const }), ...(!read.flag('watermark', marked) && { unmarked: true as const }), ...(read.flag('gear', counted) && gear && { gear }) };
  });
}

/**
 * Keeps the location and the country apart. `Chamonix, France` has both, if there is no `country:`. A code such as
 * CA only counts in `country:`, because after a location it may be a state.
 */
function readPlace(read: ReturnType<typeof fieldReader>, where: string, countries: Countries, warnings: string[]): Pick<Event, 'location' | 'country'> {
  const [location, own] = [read.text('location'), read.text('country')];
  const comma = location?.lastIndexOf(',') ?? -1;
  const last = location && countries.byName(location.slice(comma + 1).trim());
  const before = location?.slice(0, Math.max(comma, 0)).trim();
  const split = (country: Country) => ({ ...(before && { location: before }), country });
  if (!own) return last && before ? split(last) : { ...(location && { location }) };
  const country = countries.byName(own) ?? countries.byCode(own) ?? { name: own };
  if (!country.code) warnings.push(`${where}: the country "${own}" is not known, so it has no flag; use its name in English or in the language of the site, or its code of two letters`);
  const repeated = last ? last.code === country.code : location?.slice(comma + 1).trim().toLowerCase() === own.toLowerCase();
  return repeated ? split(country) : { ...(location && { location }), country };
}

/** YAML reads yes and no as texts; a series with `protected: no` must not become a protected one. */
function readProtected(value: unknown, where: string): true | string | undefined {
  if (value === undefined || value === null || value === '' || value === false) return undefined;
  if (value === true) return true;
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  if (!text || /^(yes|no|on|off|y|n)$/i.test(text)) throw new SiteError(`${where}: "protected" must be true, false or a short text such as v2`);
  return text;
}

function buildEvent(draft: Draft, metadata: Map<string, FileMeta>, countries: Countries, warnings: string[]): Event {
  const where = `${draft.where}/index.md`;
  const read = fieldReader(draft.data, where);
  const photos = buildPhotos(draft, metadata);
  if (read.choice('sort', ['date', 'name'] as const, 'date') === 'date') {
    // Files are already in name order and sort() is stable; photos without a date go last.
    photos.sort((a, b) => {
      const [x, y] = [a.meta.date ?? '9999', b.meta.date ?? '9999'];
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }
  const dateText = read.text('date');
  const ownDate = localDate(dateText);
  if (dateText && !ownDate) throw new SiteError(`${where}: date "${dateText}" must look like 2019-03-15`);
  const photoDate = photos.map((photo) => photo.meta.date).filter((date) => date !== undefined).sort()[0];

  const coverName = read.text('cover');
  const cover = coverName ? photos.find((photo) => photo.file.toLowerCase() === coverName.toLowerCase()) : photos[0];
  if (!cover) throw new SiteError(`${where}: cover "${coverName}" is not a visible photo in this folder`);

  const locked = readProtected(draft.data.protected, where);
  const [category, description] = [read.text('category'), read.text('description')];
  const tags = [...new Map(read.list('tags').map((tag) => [slugify(tag) || tag.toLowerCase(), tag])).values()];
  return {
    slug: draft.slug,
    year: draft.year,
    section: draft.section,
    title: read.text('title') ?? titleCase(draft.name),
    date: ownDate ?? photoDate ?? `${draft.year}-01-01`,
    exactDate: Boolean(ownDate ?? photoDate),
    ...readPlace(read, where, countries, warnings),
    ...(category && { category }),
    tags,
    ...(locked && { protected: locked }),
    ...(description && { description }),
    body: draft.body,
    photos,
    cover,
  };
}

const newestFirst = (a: Event, b: Event) => (a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? 1 : -1);

/** A folder with the photos of an event; `section` is the name of its folder, empty without a section. */
export type EventFolder = { section: string; year: string; name: string; dir: string };

/** Finds `content/<section>/<year>/<event>` and `content/<year>/<event>`. */
export async function findEvents(siteDir: string, warnings: string[]): Promise<EventFolder[]> {
  const contentDir = join(siteDir, 'content');
  const found: EventFolder[] = [];
  const addYear = async (section: string, year: string) => {
    const dir = join(contentDir, section, year);
    if ((await list(dir, 'files')).some((file) => IMAGE.test(file))) {
      warnings.push(`${relative(siteDir, dir)}: photos directly in a year folder are not used; put them in a folder with the name of the series`);
    }
    for (const name of await list(dir, 'dirs')) found.push({ section, year, name, dir: join(dir, name) });
  };
  for (const first of await list(contentDir, 'dirs')) {
    if (YEAR.test(first)) {
      await addYear('', first);
      continue;
    }
    const inside = await list(join(contentDir, first), 'dirs');
    if (first.toLowerCase() === STATIC) {
      if (inside.some((name) => YEAR.test(name))) warnings.push(`content/${first}: copied as it is; for photos of events use a folder with another name`);
      continue;
    }
    for (const year of inside) {
      if (YEAR.test(year)) await addYear(first, year);
      else warnings.push(`content/${first}/${year}: skipped, expected a year folder such as 2019`);
    }
  }
  return found;
}

/** `texts`, by path, are read in place of those index.md files. */
export async function scanContent(siteDir: string, warnings: string[], texts?: Map<string, string>, lang = 'en'): Promise<Section[]> {
  const drafts: Draft[] = [];
  const sections = new Map<string, { slug: string; title: string }>();
  const paths = new Map([['assets', 'the style sheet folder']]);

  for (const { section: folder, year, name, dir } of await findEvents(siteDir, warnings)) {
    const section = folder && slugOf(folder, 'content');
    if (!sections.has(folder)) {
      const path = section || ALL;
      claim(paths, path, folder || 'the overview of all years', (other) => `content: "${other}" and "${folder || 'the overview of all years'}" get the same URL (/${path}/)`);
      sections.set(folder, { slug: section, title: titleCase(folder || ALL) });
    }
    const draft = await readDraft(siteDir, section, year, name, dir, warnings, texts);
    if (!draft) continue;
    const path = [section, year, draft.slug].filter(Boolean).join('/');
    claim(paths, path, draft.where, (other) => `"${other}" and "${draft.where}" get the same URL (/${path}/)`);
    drafts.push(draft);
  }

  const countries = await loadCountries(lang);
  const metadata = await readMetadata(drafts.flatMap((draft) => draft.files));
  const events = drafts.map((draft) => buildEvent(draft, metadata, countries, warnings));
  return [...sections.values()]
    .map((section) => {
      const own = events.filter((event) => event.section === section.slug);
      const years = [...new Set(own.map((event) => event.year))].sort().reverse();
      return { ...section, years: years.map((year) => ({ year, events: own.filter((event) => event.year === year).sort(newestFirst) })) };
    })
    .filter((section) => section.years.length);
}

export async function scanPages(siteDir: string, sections: Section[], warnings: string[]): Promise<Page[]> {
  const taken = new Map(sections.flatMap((section): [string, string][] =>
    section.slug
      ? [[section.slug, `content/${section.slug}`]]
      : [[ALL, 'the overview of all years'], ...section.years.map(({ year }): [string, string] => [year, `content/${year}`])]));
  taken.set('assets', 'the style sheet folder');
  const pages: Page[] = [];
  for (const file of await list(join(siteDir, 'content'), 'files')) {
    const where = `content/${file}`;
    if (extname(file).toLowerCase() !== '.md') {
      warnings.push(`${where}: ignored, only .md files become pages; put other files in content/static/, and photos in content/<year>/<series>/`);
      continue;
    }
    const { data, body } = parseFrontMatter(await readFile(join(siteDir, 'content', file), 'utf8'), where);
    const read = fieldReader(data, where);
    for (const key of read.unknownKeys(['title', 'description', 'order', 'draft'])) warnings.push(`${where}: unknown setting "${key}"`);
    if (read.flag('draft')) continue;
    const name = parsePath(file).name;
    const slug = slugOf(name, where);
    if (slug === 'index') throw new SiteError(`${where}: the home page is generated, use another file name`);
    claim(taken, slug, where, (other) => `"${where}" and "${other}" get the same URL (/${slug}/)`);
    const description = read.text('description');
    pages.push({ slug, title: read.text('title') ?? titleCase(name), order: read.number('order') ?? 0, body, ...(description && { description }) });
  }
  return pages.sort((a, b) => a.order - b.order);
}
