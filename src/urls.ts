import type { Event, Group, Kind, Photo, Section, Variant } from './types.ts';

/** Every internal link goes through here, so that a site also works below a path such as /repo/. */
export type Urls = ReturnType<typeof makeUrls>;

export function makeUrls(baseUrl: string) {
  const base = new URL(baseUrl);
  const prefix = base.pathname.replace(/\/+$/, '');
  return {
    prefix,
    host: base.hostname,
    /** `/portfolio/` → `/repo/portfolio/` */
    path: (path: string) => prefix + path,
    absolute: (path: string) => base.origin + prefix + path,
  };
}

/** Overview of the events that are in no section. */
export const ALL = 'photos';
const folder = (section: string) => (section ? `/${section}/` : '/');

/** Site paths, without the base path. A trailing slash means a folder with an index.html. */
export const paths = {
  home: '/',
  feed: '/feed.xml',
  sitemap: '/sitemap.xml',
  robots: '/robots.txt',
  llms: '/llms.txt',
  section: (section: Pick<Section, 'slug'>) => folder(section.slug || ALL),
  year: (section: string, year: string) => `${folder(section)}${year}/`,
  event: (event: Event) => `${folder(event.section)}${event.year}/${event.slug}/`,
  /** Without .html and without trailing slash: GitHub Pages serves <id>.html here, but not <id>/. */
  photo: (event: Event, photo: Photo) => `${paths.event(event)}${photo.id}`,
  variant: (event: Event, photo: Photo, variant: Variant) => `${paths.event(event)}img/${photo.id}-${variant.longEdge}.${event.protected ? 'bin' : 'webp'}`,
  preview: (event: Event, photo: Photo) => `${paths.event(event)}img/${photo.id}-preview.jpg`,
  sheet: (hash: string) => `/assets/social-${hash}.jpg`,
  inventory: (kind: Kind) => `/${kind}/`,
  group: ({ kind, slug }: Pick<Group, 'kind' | 'slug'>) => `/${kind}/${slug}/`,
  gear: '/gear/',
  page: (slug: string) => `/${slug}/`,
};

/** `/a/` → `a/index.html`, `/a/b` → `a/b.html`, `/a/b.webp` → `a/b.webp` */
export function outputFile(path: string): string {
  const relative = path.slice(1);
  if (relative === '' || relative.endsWith('/')) return `${relative}index.html`;
  return /\.[a-z0-9]+$/.test(relative) ? relative : `${relative}.html`;
}
