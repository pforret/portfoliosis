/** A problem in the user's site folder; shown without a stack trace. */
export class SiteError extends Error {}

export type Scheme = 'dark' | 'light';
export type Link = { title: string; url: string };
export type SocialLink = { name: string; link: string; icon?: string };
export type ColourName = 'accent' | 'background' | 'text' | 'quiet' | 'line';
export type Analytics = { provider: 'simpleanalytics' } | { provider: 'google'; property: string };

export const SPACINGS = ['tight', 'airy', 'single'] as const;

/** Paths such as `/logo.svg` point into the static folder of the site. */
export type Theme = {
  scheme: Scheme;
  /** Room around the photos in a grid; `single` also shows them one per screen. */
  spacing: (typeof SPACINGS)[number];
  colors: Partial<Record<ColourName, string>>;
  /**
   * A Google Fonts family or a font file in content/static/. Only what site.yml says: the default fonts are filled
   * in by prepareTheme(), because the watermark does not follow them. `system` is the fonts of the visitor's device.
   */
  font: { text?: string; heading?: string; system?: true };
  logo?: string;
  favicon?: string;
  css?: string;
};

export const TRANSITIONS = ['morph', 'fade', 'black', 'blur', 'none'] as const;
/** `banner` is the number of events on the home page; 0 is no banner. */
export type Slideshow = { seconds: number; transition: (typeof TRANSITIONS)[number]; banner: number };

/** As in ImageMagick. */
export const POSITIONS = ['NorthWest', 'North', 'NorthEast', 'West', 'Center', 'East', 'SouthWest', 'South', 'SouthEast'] as const;
/** A line of text on every published photo. `size` and `margin` are percentages of the long edge. */
export type Watermark = {
  /** With `{year}` and `{author}`. */
  text: string;
  position: (typeof POSITIONS)[number];
  /** A Google Fonts family. */
  font?: string;
  /** Only there when it is on, because every setting is part of the key of the cached photos. */
  italic?: true;
  size: number;
  color: string;
  shadow?: string;
  margin: number;
  opacity: number;
};

export type Config = {
  title: string;
  description: string;
  author: string;
  lang: string;
  baseUrl: string;
  theme: Theme;
  nav?: Link[];
  /** Markdown. */
  footer: string;
  social: SocialLink[];
  analytics?: Analytics;
  /** The user's own HTML for the head of every page. */
  head: string;
  /** Shows camera, lens and exposure on the photo pages. */
  metadata: boolean;
  /** Lets crawlers in that collect for training AI models. */
  aiTraining: boolean;
  images: { widths: number[]; quality: number };
  /** The overviews that may be made. */
  inventory: Kind[];
  /** Makes the page /gear/. */
  gear?: GearSettings;
  slideshow: Slideshow;
  watermark?: Watermark;
};

/** The kinds of overviews that come from index.md; also the first part of their addresses. In the order of the footer. */
export const KINDS = ['categories', 'tags', 'countries', 'locations'] as const;
export type Kind = (typeof KINDS)[number];

/** Local date-time text, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM[:SS]`. Never converted between time zones. */
export type LocalDate = string;

export type PhotoMeta = {
  date?: LocalDate;
  title?: string;
  caption?: string;
  keywords: string[];
  camera?: string;
  lens?: string;
  focalLength?: string;
  aperture?: string;
  shutter?: string;
  iso?: string;
};

/** What a photo says about its camera and lens, as ExifTool reads it. Only for /gear/; photo pages use PhotoMeta. */
export type RawGear = { make?: string; model?: string; lensModel?: string; lens?: string; lensId?: string; mm?: number; f?: number };
/** The keys are in small letters: names in photos, with the name to show, or false to leave it out. */
export type GearSettings = { cameras: Map<string, string | false>; names: Map<string, string | false>; lenses: string[] };

export type Variant = { width: number; height: number; longEdge: number; file: string };
export type ImageSet = { variants: Variant[]; preview: Variant; placeholder: string };

export type Photo = {
  id: string;
  file: string;
  source: string;
  meta: PhotoMeta;
  alt?: string;
  /** Chosen for the home page, with `featured: true` in index.md. */
  featured?: true;
  /** Published without the watermark of the site, with `watermark: false` in index.md. */
  unmarked?: true;
  /** Left out with `gear: false` in index.md. */
  gear?: RawGear;
  images?: ImageSet;
};

/** `code` is that of its flag, such as `ar` or `gb-sct`; a country that we do not know has none. */
export type Country = { name: string; code?: string };

export type Event = {
  slug: string;
  year: string;
  /** Empty for `content/<year>/<event>`, without a section. */
  section: string;
  title: string;
  date: LocalDate;
  /** False when only the year folder is known. */
  exactDate: boolean;
  /** Without the country. */
  location?: string;
  country?: Country;
  category?: string;
  tags: string[];
  /** With `protected:` in index.md: nowhere listed, and encrypted. A text gives the series another password. */
  protected?: true | string;
  description?: string;
  body: string;
  photos: Photo[];
  cover: Photo;
};

/** A photo away from the page of its event, where its addresses still need that event. */
export type Shown = { event: Event; photo: Photo };

export type Year = { year: string; events: Event[] };
/** The events of `content/<year>/` are in a section with an empty slug. */
export type Section = { slug: string; title: string; years: Year[] };
export type Page = { slug: string; title: string; description?: string; order: number; body: string };
/** The series, newest first, with the same tag, category, country or location; `country` is also there for a location. */
export type Group = { kind: Kind; name: string; slug: string; country?: Country; events: Event[] };
/** Only kinds that have a group. */
export type Inventory = { kind: Kind; groups: Group[] }[];
/** One camera or lens. `years` has the number of photos of each year that has any; `first` and `last` need a date. */
export type GearLine = { name: string; total: number; years: Map<string, number>; first?: Shown; last?: Shown };
export type Gear = { cameras: GearLine[]; lenses: GearLine[] };
export type Site = { config: Config; sections: Section[]; pages: Page[]; inventory: Inventory; gear?: Gear; warnings: string[] };
