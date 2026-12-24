import { newestFirst } from './render/format.ts';
import { slugify } from './text.ts';
import { KINDS, SiteError, type Country, type Event, type Group, type Inventory, type Kind, type Site } from './types.ts';

/** What one series has of a kind: the name, and the end of its address; without letters a-z or digits there is none. */
type Entry = { name: string; slug: string; country?: Country };

const countrySlug = ({ name, code }: Country): string => slugify(name) || (code ?? '');

export function entries(event: Event, kind: Kind): Entry[] {
  const { category, tags, location, country } = event;
  if (kind === 'categories') return category ? [{ name: category, slug: slugify(category) }] : [];
  if (kind === 'tags') return tags.map((name) => ({ name, slug: slugify(name) }));
  if (kind === 'countries') return country ? [{ name: country.name, slug: countrySlug(country), country }] : [];
  if (!location) return [];
  // With the country, so that places with the same name stay apart.
  const parts = [...(country ? [countrySlug(country)] : []), slugify(location)];
  return [{ name: location, slug: parts.every(Boolean) ? parts.join('/') : '', ...(country && { country }) }];
}

/** Stops when a section or page of the user has the address of a page that we make. */
export function freeAddress({ sections, pages }: Pick<Site, 'sections' | 'pages'>, slug: string, what: string, advice: string): void {
  const taken = sections.some((section) => section.slug === slug) ? `content/${slug}` : pages.some((page) => page.slug === slug) ? `content/${slug}.md` : undefined;
  if (taken) throw new SiteError(`"${taken}" and ${what} get the same URL (/${slug}/). Rename the first, or ${advice}.`);
}

const ONE: Record<Kind, string> = { categories: 'category', tags: 'tag', countries: 'country', locations: 'location' };

/** Groups the series by what their index.md says, for each kind that is used and that site.yml allows. */
export function makeInventory({ config, sections, pages, warnings }: Omit<Site, 'inventory' | 'gear'>): Inventory {
  const events = newestFirst({ sections });
  const inventory: Inventory = [];
  for (const kind of KINDS.filter((name) => config.inventory.includes(name))) {
    const groups = new Map<string, Group>();
    const nameless = new Set<string>();
    for (const event of events) {
      for (const { name, slug, country } of entries(event, kind)) {
        if (!slug) nameless.add(name);
        else if (groups.has(slug)) groups.get(slug)!.events.push(event);
        else groups.set(slug, { kind, name, slug, events: [event], ...(country && { country }) });
      }
    }
    for (const name of nameless) warnings.push(`There is no page for the ${ONE[kind]} "${name}", because it has no letters (a-z) or digits to make a URL from`);
    if (!groups.size) continue;
    if (kind === 'countries') warnTwice([...groups.values()], warnings);
    freeAddress({ sections, pages }, kind, `the overview of all ${kind}`, `leave out "${kind}" with "inventory:" in site.yml`);
    const order = new Intl.Collator(config.lang, { numeric: true, sensitivity: 'base' });
    inventory.push({
      kind,
      groups: [...groups.values()].sort((a, b) => order.compare(a.name, b.name) || order.compare(a.country?.name ?? '', b.country?.name ?? '')),
    });
  }
  return inventory;
}

function warnTwice(groups: Group[], warnings: string[]): void {
  for (const same of Map.groupBy(groups, ({ country }) => country?.code).entries()) {
    const [code, found] = same;
    if (code && found.length > 1) warnings.push(`${found.map(({ name }) => `"${name}"`).join(' and ')} are the same country, but get pages of their own; use one name in every index.md`);
  }
}

/** The group with its page, or undefined when that page is not made. */
export const findGroup = (inventory: Inventory, kind: Kind, slug: string): Group | undefined =>
  inventory.find((part) => part.kind === kind)?.groups.find((group) => group.slug === slug);
