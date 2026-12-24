import { facts, summary } from './render/format.ts';
import type { Site } from './types.ts';
import { paths, type Urls } from './urls.ts';

/** The user's text on one line, without brackets that would break a link. */
const line = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/[\\[\]]/g, '\\$&');

/** A summary of the site for chatbots, in the format of https://llmstxt.org/. */
export function llms({ config, sections, pages }: Site, urls: Urls): string {
  const item = (title: string, path: string, notes?: string) => `- [${line(title)}](${urls.absolute(path)})${notes ? `: ${line(notes)}` : ''}`;
  const lists = [
    ...sections.map((section) => ({
      title: section.title,
      items: section.years.flatMap(({ events }) => events).map((event) =>
        item(event.title, paths.event(event), [facts(event, config.lang), event.description ?? summary(event.body)].filter(Boolean).join('. '))),
    })),
    { title: 'Pages', items: pages.map((page) => item(page.title, paths.page(page.slug), page.description)) },
  ];
  return `${[
    `# ${line(config.title)}`,
    config.description && `> ${line(config.description)}`,
    // Without an author in site.yml it is the title.
    config.author !== config.title && `Photos by ${line(config.author)}.`,
    ...lists.filter(({ items }) => items.length).map(({ title, items }) => `## ${line(title)}\n\n${items.join('\n')}`),
  ].filter(Boolean).join('\n\n')}\n`;
}
