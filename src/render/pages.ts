import type { Event, ImageSet, Page, Photo, Section, Shown, Variant } from '../types.ts';
import { paths } from '../urls.ts';
import { altText, eventDate, featuredPhotos, markdown, newestFirst, showDateTime, summary } from './format.ts';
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
  return html`<span class="frame" style="background-image:url(${placeholder})"><img src="${src(fallback)}" srcset="${variants.map((variant) => `${src(variant)} ${variant.width}w`).join(', ')}" sizes="${sizes}" width="${width}" height="${height}" alt="${altText(event, photo)}" ${eager ? (first ? html`fetchpriority="high"` : '') : html`loading="lazy"`} decoding="async"></span>`;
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

function eventGrid(context: Context, events: Event[], level: 'h2' | 'h3', eager: boolean): Html {
  const { urls } = context;
  return html`<ul class="rows covers">${events.map((event, i) => {
    const title = level === 'h2' ? html`<h2>${event.title}</h2>` : html`<h3>${event.title}</h3>`;
    return html`
<li style="--r:${ratio(event.cover)}"><a href="${urls.path(paths.event(event))}">${image(context, event, event.cover, rowSizes(event.cover, COVER_ROW), eager && i < EAGER, eager && i === 0)}
<div class="label">${title}<p>${place(context, event)}</p></div></a></li>`;
  })}
</ul>`;
}

const place = ({ site }: Context, event: Event) => [event.location, eventDate(event, site.config.lang)].filter(Boolean).join(' · ');
const count = (total: number, one: string) => `${total} ${one}${total === 1 ? '' : 's'}`;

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
    { path: paths.year(section.slug, year), title: `${section.title} ${year}`, description: events.map((event) => event.title).join(', '), section: paths.section(section), fade: true, ...(cover && { image: { event: cover, photo: cover.cover } }) },
    html`<div class="heading"><p class="trail"><a href="${urls.path(paths.section(section))}">${section.title}</a></p>
<h1>${year}</h1></div>
${eventGrid(context, events, 'h2', true)}`,
  );
}

export function eventPage(context: Context, section: Section, event: Event): string {
  const { urls, site } = context;
  const facts = [event.location, eventDate(event, site.config.lang), count(event.photos.length, 'photo')].filter(Boolean).join(' · ');
  return layout(
    context,
    { path: paths.event(event), title: event.title, description: event.description ?? (summary(event.body) || facts), section: paths.section(section), image: { event, photo: event.cover }, script: 'gallery', fade: true, ...(event.photos.slice(0, EXPECT).includes(event.cover) && { expect: 'cover' }) },
    html`<div class="heading"><p class="trail"><a href="${urls.path(paths.section(section))}">${section.title}</a> / <a href="${urls.path(paths.year(section.slug, event.year))}">${event.year}</a></p>
<h1>${event.title}</h1>
<p class="facts">${facts}</p>
${event.body && html`<div class="prose">${markdown(event.body, urls)}</div>`}</div>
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
      description: meta.caption ?? [meta.title, event.title, event.location, eventDate(event, site.config.lang)].filter(Boolean).join(' · '),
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
