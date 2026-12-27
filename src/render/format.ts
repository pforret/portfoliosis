import { Marked } from 'marked';
import type { Config, Event, LocalDate, Photo, Shown, Site } from '../types.ts';
import type { Urls } from '../urls.ts';
import { raw, type Html } from './html.ts';

/** `2017-05-01T00:38:44` → `1 May 2017`, the same on every computer whatever its time zone. */
export function showDate(date: LocalDate, lang: string): string {
  const [year, month, day] = date.slice(0, 10).split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { dateStyle: 'long', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, day));
}

export const showDateTime = (date: LocalDate, lang: string): string =>
  showDate(date, lang) + (date.length > 10 ? `, ${date.slice(11, 16)}` : '');

export const eventDate = (event: Event, lang: string): string => (event.exactDate ? showDate(event.date, lang) : event.year);

/** `Brussels, Belgium` */
export const placeText = ({ location, country }: Event): string => [location, country?.name].filter(Boolean).join(', ');

export const count = (total: number, one: string): string => `${total} ${one}${total === 1 ? '' : 's'}`;

/** `Brussels · 15 March 2019 · 24 photos` */
export const facts = (event: Event, lang: string): string =>
  [placeText(event), eventDate(event, lang), count(event.photos.length, 'photo')].filter(Boolean).join(' · ');

/** `March 2019` */
function showMonth(date: LocalDate, lang: string): string {
  const [year, month] = date.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, 1));
}

export const photosFrom = (when: string, author: string): string => `Photos from ${when} by ${author}`;

/** For search engines and link previews of a series without a text of its own: `Photos from March 2019 by Ann · Landscape · Chamonix, France · 24 photos · snow`, with the tags that fit. */
export function describe(event: Event, { author, lang }: Pick<Config, 'author' | 'lang'>, max = 160): string {
  let text = [photosFrom(event.exactDate ? showMonth(event.date, lang) : event.year, author), event.category, placeText(event), count(event.photos.length, 'photo')].filter(Boolean).join(' · ');
  event.tags.forEach((tag, i) => {
    const longer = `${text}${i ? ', ' : ' · '}${tag}`;
    if (longer.length <= max) text = longer;
  });
  return text;
}

/** Renders the user's Markdown; links such as /about/ get the base path of the site. */
export function markdown(text: string, urls: Urls, { inline = false } = {}): Html {
  const marked = new Marked({
    async: false,
    walkTokens(token) {
      if ((token.type === 'link' || token.type === 'image') && /^\/(?!\/)/.test(token.href)) token.href = urls.path(token.href);
    },
  });
  return raw((inline ? marked.parseInline(text) : marked.parse(text)) as string);
}

export function summary(text: string, max = 160): string {
  const plain = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= max ? plain : `${plain.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

export const newestFirst = (site: Pick<Site, 'sections'>): Event[] =>
  site.sections
    .flatMap((section) => section.years.flatMap((year) => year.events))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

/** The photos chosen for the home page, newest first; those without a date go last. */
export function featuredPhotos(site: Site): Shown[] {
  const key = ({ photo }: Shown) => photo.meta.date ?? '';
  return newestFirst(site)
    .flatMap((event) => event.photos.filter((photo) => photo.featured).map((photo) => ({ event, photo })))
    .sort((a, b) => (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0));
}

export const altText = (event: Event, photo: Photo): string => photo.alt ?? photo.meta.caption ?? photo.meta.title ?? event.title;
