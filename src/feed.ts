import { stat } from 'node:fs/promises';
import { eventDate, newestFirst, placeText, summary } from './render/format.ts';
import { escape } from './render/html.ts';
import type { LocalDate, Site } from './types.ts';
import { paths, type Urls } from './urls.ts';

const MAX_ITEMS = 20;

/** The date as it was at the event, written as GMT: RSS needs a time zone, but photos have none. */
function rssDate(date: LocalDate): string {
  const [year, month, day, hour = 0, minute = 0, second = 0] = date.split(/\D/).map(Number) as [number, number, number, number?, number?, number?];
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second)).toUTCString();
}

/** RSS 2.0 with the newest events. */
export async function feed(site: Site, urls: Urls): Promise<string> {
  const { config } = site;
  const items = await Promise.all(newestFirst(site).slice(0, MAX_ITEMS).map(async (event) => {
    const link = escape(urls.absolute(paths.event(event)));
    const { preview } = event.cover.images!;
    const image = escape(urls.absolute(paths.preview(event, event.cover)));
    const text = event.description ?? (summary(event.body, 400) || [placeText(event), eventDate(event, config.lang)].filter(Boolean).join(' · '));
    // The description is HTML inside XML, hence escaped twice.
    const description = `<p><img src="${image}" width="${preview.width}" height="${preview.height}" alt=""></p><p>${escape(text)}</p>`;
    return `<item>
<title>${escape(event.title)}</title>
<link>${link}</link>
<guid>${link}</guid>
${event.exactDate ? `<pubDate>${rssDate(event.date)}</pubDate>\n` : ''}<description>${escape(description)}</description>
<enclosure url="${image}" length="${(await stat(preview.file)).size}" type="image/jpeg"/>
</item>`;
  }));
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${escape(config.title)}</title>
<link>${escape(urls.absolute(paths.home))}</link>
<description>${escape(config.description || config.title)}</description>
<language>${escape(config.lang)}</language>
<atom:link href="${escape(urls.absolute(paths.feed))}" rel="self" type="application/rss+xml"/>
${items.join('\n')}
</channel>
</rss>
`;
}
