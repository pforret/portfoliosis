import { entries, findGroup } from '../inventory.ts';
import { titleCase } from '../text.ts';
import type { Country, Event, Gear, GearLine, Group, ImageSet, Kind, Page, Photo, Section, Shown, Variant } from '../types.ts';
import { paths } from '../urls.ts';
import { altText, count, describe, eventDate, featuredPhotos, markdown, newestFirst, photosFrom, placeText, showDate, showDateTime, summary } from './format.ts';
import { html, raw, type Html } from './html.ts';
import { layout, type Context, type Script } from './layout.ts';

/** Row heights in pixels, for the `sizes` hint; keep in step with --row in style.css. */
const PHOTO_ROW = 340;
const COVER_ROW = 440;
/** Rows are stretched to fill the width, by about this much. */
const STRETCH = 1.25;
const EAGER = 3;
/** An event page waits for its cover before the first paint, but only if it is one of the first photos. */
const EXPECT = 12;

function imagesOf(photo: Photo): ImageSet {
  if (!photo.images) throw new Error(`No images made for ${photo.file}`);
  return photo.images;
}

const largest = (photo: Photo): Variant => imagesOf(photo).variants.at(-1) as Variant;
const ratio = (photo: Photo): number => Math.round((largest(photo).width / largest(photo).height) * 1e4) / 1e4;

/** The placeholder is on a frame around the photo, so that the photo can fade in over it. */
function image({ urls }: Context, event: Event, photo: Photo, sizes: string, eager: boolean, first: boolean): Html {
  const { variants, placeholder } = imagesOf(photo);
  const { width, height } = largest(photo);
  const fallback = variants.find((variant) => variant.longEdge >= 800) ?? largest(photo);
  const src = (variant: Variant) => urls.path(paths.variant(event, photo, variant));
  const srcset = variants.map((variant) => `${src(variant)} ${variant.width}w`).join(', ');
  // Only unlock.js can read these files; until then an empty picture of the same shape keeps the place.
  if (event.protected) return html`<span class="frame" style="background-image:url(${placeholder})"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'/%3E" data-srcset="${srcset}" width="${width}" height="${height}" alt="${altText(event, photo)}" ${!eager && html`loading="lazy"`} decoding="async"></span>`;
  return html`<span class="frame" style="background-image:url(${placeholder})"><img src="${src(fallback)}" srcset="${srcset}" sizes="${sizes}" width="${width}" height="${height}" alt="${altText(event, photo)}" ${eager ? (first ? html`fetchpriority="high"` : '') : html`loading="lazy"`} decoding="async"></span>`;
}

/** `sizes` for a photo in a justified row of the given height; on phones a photo is at most the full width. */
const rowSizes = (photo: Photo, row: number) => `(max-width: 640px) 100vw, min(100vw, ${Math.round(ratio(photo) * row * STRETCH)}px)`;

/** `sizes` for a photo that fits on the screen; keep in step with the 86vh in style.css. */
const screenSizes = (photo: Photo) => `min(100vw, calc(86vh * ${ratio(photo)}))`;

/**
 * The photos may be of several events, as on the home page; the lightbox steps through all of them.
 * An event page marks its cover, for the transition from and to the pages that show it.
 */
function photoGrid(context: Context, shown: Shown[], eager: boolean, cover?: Photo): Html {
  const { urls, site, lightbox } = context;
  const { transition, seconds } = site.config.slideshow;
  const single = site.config.theme.spacing === 'single';
  return html`<ul class="rows" data-gallery data-lib="${urls.path(lightbox)}" data-transition="${transition}" data-seconds="${seconds}">${shown.map(({ event, photo }, i) => {
    const full = largest(photo);
    const { title, caption } = photo.meta;
    const srcset = imagesOf(photo).variants.map((variant) => `${urls.path(paths.variant(event, photo, variant))} ${variant.width}w`).join(', ');
    return html`
<li style="--r:${ratio(photo)}${single && `;--w:${full.width}px`}"${photo === cover && raw(' id="cover" data-cover')}><a href="${urls.path(paths.photo(event, photo))}" data-pswp-src="${urls.path(paths.variant(event, photo, full))}" data-pswp-width="${full.width}" data-pswp-height="${full.height}" data-pswp-srcset="${srcset}"${title && html` data-title="${title}"`}${caption && caption !== title && html` data-caption="${caption}"`}>${image(context, event, photo, single ? screenSizes(photo) : rowSizes(photo, PHOTO_ROW), eager && i < EAGER, eager && i === 0)}</a></li>`;
  })}
</ul>`;
}

/** A cover that links to a page, with a title and a line of text; `text` has no links, because the cover is one. */
type Cover = { event: Event; path: string; title: unknown; text: unknown };

function coverGrid(context: Context, covers: Cover[], level: 'h2' | 'h3', eager: boolean): Html {
  const { urls } = context;
  return html`<ul class="rows covers">${covers.map(({ event, path, title: name, text }, i) => {
    const title = level === 'h2' ? html`<h2>${name}</h2>` : html`<h3>${name}</h3>`;
    return html`
<li style="--r:${ratio(event.cover)}"><a href="${urls.path(path)}">${image(context, event, event.cover, rowSizes(event.cover, COVER_ROW), eager && i < EAGER, eager && i === 0)}
<div class="label">${title}<p>${text}</p></div></a></li>`;
  })}
</ul>`;
}

const eventGrid = (context: Context, events: Event[], level: 'h2' | 'h3', eager: boolean): Html =>
  coverGrid(context, events.map((event) => ({ event, path: paths.event(event), title: event.title, text: place(context, event) })), level, eager);

const join = (parts: unknown[], separator: string): Html => html`${parts.filter(Boolean).map((part, i) => html`${i > 0 && separator}${part}`)}`;

/**
 * The name with its flag before it. The flag is not an <img>, because scripts and styles take those for photos, and
 * stays on one line with the first word only, because some names are longer than a phone is wide.
 */
function flagged({ urls, flags }: Context, { name, code }: Country): Html {
  if (!code) return html`${name}`;
  const [, first, rest] = /^(\S+)([^]*)$/.exec(name) ?? [];
  return html`<span class="flagged"><span class="flag" style="background-image:url('${urls.path(`${flags}${code}.svg`)}')"></span>${first}</span>${rest}`;
}

/** The names of one kind that a series has, as links to their pages if there are any. */
const links = (context: Context, event: Event, kind: Kind): Html[] =>
  entries(event, kind).map(({ name, slug, country }) => {
    const text = kind === 'countries' && country ? flagged(context, country) : name;
    const group = findGroup(context.site.inventory, kind, slug);
    return group ? html`<a href="${context.urls.path(paths.group(group))}">${text}</a>` : html`${text}`;
  });

/** For a cover or slide, that is a link as a whole. */
const place = (context: Context, event: Event): Html =>
  join([join([event.location, event.country && flagged(context, event.country)], ', '), eventDate(event, context.site.config.lang)].filter((part) => String(part)), ' · ');

/** Only the first photo loads with the page; banner.js fetches the others when it needs them. */
function banner(context: Context, events: Event[]): Html {
  const { urls, site } = context;
  const { transition, seconds } = site.config.slideshow;
  // The photo fills the whole banner, so a wide one is wider than a narrow screen.
  const sizes = (photo: Photo) => `max(100vw, calc(70vh * ${ratio(photo)}))`;
  return html`<section class="banner" aria-label="Newest events" data-banner data-transition="${transition}" data-seconds="${seconds}">${events.map((event, i) => html`
<a class="slide${i === 0 ? ' current' : ''}" href="${urls.path(paths.event(event))}"${i > 0 && raw(' hidden inert')}>${image(context, event, event.cover, sizes(event.cover), i === 0, i === 0)}
<div class="label"><h2>${event.title}</h2><p>${place(context, event)}</p></div></a>`)}
${events.length > 1 && html`<button type="button" hidden aria-label="Pause"><svg aria-hidden="true" viewBox="0 0 32 32"><path class="play" d="M10 6v20l16-10z"/><path class="pause" d="M9 6h5v20H9zM18 6h5v20h-5z"/></svg></button>`}
</section>`;
}

export function homePage(context: Context): string {
  const { site } = context;
  const events = newestFirst(site);
  const cover = events[0];
  const newest = events.slice(0, site.config.slideshow.banner);
  const featured = featuredPhotos(site);
  // Below a banner nothing loads early: its first photo comes first.
  const eager = !newest.length;
  const scripts: Script[] = [...(newest.length > 1 ? ['banner' as const] : []), ...(featured.length ? ['gallery' as const] : [])];
  return layout(
    context,
    { path: paths.home, description: site.config.description, fade: true, ...(scripts.length && { script: scripts }), ...(cover && { image: { event: cover, photo: cover.cover } }) },
    html`<h1 class="hidden">${site.config.title}</h1>
${newest.length > 0 && banner(context, newest)}
${site.config.description && html`<p class="intro">${site.config.description}</p>`}
${featured.length ? photoGrid(context, featured, eager) : eventGrid(context, events, 'h2', eager)}`,
  );
}

export function sectionPage(context: Context, section: Section): string {
  const { urls } = context;
  const cover = section.years[0]?.events[0];
  return layout(
    context,
    { path: paths.section(section), title: section.title, description: `${section.title} · ${context.site.config.title}`, section: paths.section(section), fade: true, ...(cover && { image: { event: cover, photo: cover.cover } }) },
    html`<div class="heading"><h1>${section.title}</h1></div>
${section.years.map(({ year, events }, i) => html`<section>
<h2 class="year"><a href="${urls.path(paths.year(section.slug, year))}">${year}</a></h2>
${eventGrid(context, events, 'h3', i === 0)}
</section>`)}`,
  );
}

export function yearPage(context: Context, section: Section, year: string, events: Event[]): string {
  const { urls } = context;
  const cover = events[0];
  return layout(
    context,
    { path: paths.year(section.slug, year), title: `${section.title} ${year}`, description: `${photosFrom(year, context.site.config.author)}: ${events.map((event) => event.title).join(', ')}`, section: paths.section(section), fade: true, ...(cover && { image: { event: cover, photo: cover.cover } }) },
    html`<div class="heading"><p class="trail"><a href="${urls.path(paths.section(section))}">${section.title}</a></p>
<h1>${year}</h1></div>
${eventGrid(context, events, 'h2', true)}`,
  );
}

const series = (group: Group) => `${group.events.length} series`;

/** All names of one kind, each with the cover of its newest series. */
export function inventoryPage(context: Context, kind: Kind, groups: Group[]): string {
  const { site } = context;
  const path = paths.inventory(kind);
  const title = titleCase(kind);
  const cover = groups.map(({ events }) => events[0]!).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0]!;
  const covers = groups.map((group) => ({
    event: group.events[0]!,
    path: paths.group(group),
    title: kind === 'countries' && group.country ? flagged(context, group.country) : group.name,
    text: join([kind === 'locations' && group.country && flagged(context, group.country), series(group)], ' · '),
  }));
  return layout(
    context,
    { path, title, description: `${title} · ${site.config.title}`, section: path, fade: true, image: { event: cover, photo: cover.cover } },
    html`<div class="heading"><h1>${title}</h1></div>
${coverGrid(context, covers, 'h2', true)}`,
  );
}

/** The series with one tag, or of one category, country or location. */
export function groupPage(context: Context, group: Group): string {
  const { urls } = context;
  const { kind, name, country, events } = group;
  const cover = events[0]!;
  const overview = paths.inventory(kind);
  return layout(
    context,
    { path: paths.group(group), title: kind === 'locations' ? placeText(cover) : name, description: events.map((event) => event.title).join(', '), section: overview, fade: true, image: { event: cover, photo: cover.cover } },
    html`<div class="heading"><p class="trail"><a href="${urls.path(overview)}">${titleCase(kind)}</a></p>
<h1>${kind === 'countries' && country ? flagged(context, country) : name}</h1>
<p class="facts">${join([kind === 'locations' && links(context, cover, 'countries')[0], series(group)], ' · ')}</p></div>
${eventGrid(context, events, 'h2', true)}`,
  );
}

/** One block for each year, stronger with more photos; the line of text above it says the same in words. */
function gearList(context: Context, title: string, lines: GearLine[], years: string[]): Html {
  const { urls, site } = context;
  const most = Math.max(...lines.flatMap(({ years: used }) => [...used.values()]));
  const day = ({ event, photo }: Shown, which: string) =>
    html`<a href="${urls.path(paths.photo(event, photo))}"><span class="hidden">${which} photo: </span>${showDate(photo.meta.date!, site.config.lang)}</a>`;
  return html`<section class="gear">
<h2>${title}</h2>
<ul>${lines.map(({ name, total, years: used, first, last }) => html`
<li><div><h3>${name}</h3>
<p class="facts">${first && last && html`${day(first, 'First')}${first.photo.meta.date!.slice(0, 10) !== last.photo.meta.date!.slice(0, 10) && html` – ${day(last, 'Last')}`} · `}${count(total, 'photo')}</p></div>
${first && html`<div class="years" aria-hidden="true">${years.map((year) => {
  const photos = used.get(year);
  return photos ? html`<i style="opacity:${(0.35 + 0.65 * Math.sqrt(photos / most)).toFixed(2)}"></i>` : html`<b></b>`;
})}</div>`}</li>`)}
</ul>
${years.length > 0 && html`<p class="scale" aria-hidden="true"><span>${years[0]}</span>${years.length > 1 && html`<span>${years.at(-1)}</span>`}</p>`}
</section>
`;
}

/** Cameras and lenses in order of first use, on one scale of years. */
export function gearPage(context: Context, { cameras, lenses }: Gear): string {
  const { site } = context;
  const used = [...cameras, ...lenses].flatMap(({ years }) => [...years.keys()]).sort();
  const start = Number(used[0]);
  const years = used.length ? Array.from({ length: Number(used.at(-1)) - start + 1 }, (_, i) => String(start + i)) : [];
  const cover = newestFirst(site)[0]!;
  return layout(
    context,
    { path: paths.gear, title: 'Gear', description: `Cameras and lenses · ${site.config.title}`, section: paths.gear, image: { event: cover, photo: cover.cover } },
    html`<div class="heading"><h1>Gear</h1>
<p class="facts">Cameras and lenses in the photos on this site, in order of first use</p></div>
${cameras.length > 0 && gearList(context, 'Cameras', cameras, years)}${lenses.length > 0 && gearList(context, 'Lenses', lenses, years)}`,
  );
}

export function eventPage(context: Context, section: Section, event: Event): string {
  const { urls, site } = context;
  const { lang } = site.config;
  const where = join([...links(context, event, 'locations'), ...links(context, event, 'countries')], ', ');
  const known = join([...links(context, event, 'categories'), where, eventDate(event, lang), count(event.photos.length, 'photo')].filter((part) => String(part)), ' · ');
  const tags = links(context, event, 'tags');
  // A protected series may be the only one of its year or section, and then these have no page.
  const listed = site.sections.find(({ slug }) => slug === section.slug);
  const trail = join([
    listed && html`<a href="${urls.path(paths.section(section))}">${section.title}</a>`,
    listed?.years.some(({ year }) => year === event.year) && html`<a href="${urls.path(paths.year(section.slug, event.year))}">${event.year}</a>`,
  ], ' / ');
  return layout(
    context,
    { path: paths.event(event), title: event.title, ...(!event.title.includes(event.year) && { shareTitle: `${event.title} ${event.year}` }), description: event.description ?? (summary(event.body) || describe(event, site.config)), section: paths.section(section), image: { event, photo: event.cover }, script: 'gallery', fade: true, ...(event.photos.slice(0, EXPECT).includes(event.cover) && { expect: 'cover' }) },
    html`<div class="heading">${listed && html`<p class="trail">${trail}</p>
`}<h1>${event.title}</h1>
<p class="facts">${known}</p>
${tags.length > 0 && html`<ul class="tags" aria-label="Tags">${tags.map((tag) => html`<li>${tag}</li>`)}</ul>
`}${event.body && html`<div class="prose">${markdown(event.body, urls)}</div>`}</div>
${photoGrid(context, event.photos.map((photo) => ({ event, photo })), true, event.cover)}`,
  );
}

const arrow = (path: string, name: string) => html`<svg aria-hidden="true" viewBox="0 0 24 48"><path d="${path}"/></svg><span class="hidden">${name}</span>`;

export function photoPage(context: Context, section: Section, event: Event, index: number): string {
  const { urls, site } = context;
  const photo = event.photos[index] as Photo;
  const previous = event.photos[index - 1];
  const next = event.photos[index + 1];
  const { meta } = photo;
  const position = `${index + 1} / ${event.photos.length}`;
  const details: [string, string | undefined][] = [
    ['Date', meta.date && showDateTime(meta.date, site.config.lang)],
    ...(site.config.metadata ? [
      ['Camera', meta.camera],
      ['Lens', meta.lens],
      ['Exposure', [meta.focalLength, meta.aperture, meta.shutter, meta.iso && `ISO ${meta.iso}`].filter(Boolean).join(' · ').replace(/(?<!·) (?!·)/g, '\u00a0')],
    ] as [string, string | undefined][] : []),
    ['Keywords', meta.keywords.join(', ')],
  ];
  const shown = details.filter(([, value]) => value);
  const caption = meta.caption !== meta.title ? meta.caption : undefined;
  return layout(
    context,
    {
      path: paths.photo(event, photo),
      title: meta.title ? `${meta.title} · ${event.title}` : `${event.title} (${position})`,
      description: meta.caption ?? [meta.title, event.title, placeText(event), eventDate(event, site.config.lang)].filter(Boolean).join(' · '),
      section: paths.section(section),
      image: { event, photo },
      script: 'photo',
    },
    html`<div class="viewer">
<figure class="photo" style="--r:${ratio(photo)};--w:${largest(photo).width}px">
${image(context, event, photo, screenSizes(photo), true, true)}
</figure>
<nav class="pager" aria-label="Photos">
${previous ? html`<a rel="prev" href="${urls.path(paths.photo(event, previous))}">${arrow('M18 6 6 24l12 18', 'Previous photo')}</a>` : html`<span></span>`}
<a class="up" href="${urls.path(paths.event(event))}">${event.title}</a>
${next ? html`<a rel="next" href="${urls.path(paths.photo(event, next))}">${arrow('m6 6 12 18L6 42', 'Next photo')}</a>` : html`<span></span>`}
</nav>
</div>
<div class="about">
<div><h1>${meta.title ?? event.title}</h1>
<p class="facts">${position}</p>
${caption && html`<p>${caption}</p>`}</div>
${shown.length > 0 && html`<dl>${shown.map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`)}</dl>`}
</div>`,
  );
}

export function textPage(context: Context, page: Page): string {
  const path = paths.page(page.slug);
  const hasTitle = /^#\s/.test(page.body);
  return layout(
    context,
    { path, title: page.title, description: page.description ?? summary(page.body), section: path },
    html`<article class="prose">${!hasTitle && html`<h1>${page.title}</h1>`}${markdown(page.body, context.urls)}</article>`,
  );
}

export function notFoundPage(context: Context): string {
  return layout(
    context,
    { path: '/404.html', title: 'Page not found', description: '', noindex: true },
    html`<div class="heading"><h1>Page not found</h1><p>There is nothing at this address. <a href="${context.urls.path(paths.home)}">See all photos</a></p></div>`,
  );
}
