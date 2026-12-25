import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { readLens } from './gear.ts';
import { fieldReader, parseYaml, type Fields } from './text.ts';
import { KINDS, POSITIONS, SiteError, SPACINGS, TRANSITIONS, type Analytics, type ColourName, type Config, type GearSettings, type Kind, type Link, type Slideshow, type SocialLink, type Theme, type Watermark } from './types.ts';

const KEYS = ['title', 'description', 'author', 'lang', 'baseUrl', 'theme', 'nav', 'footer', 'social', 'analytics', 'head', 'metadata', 'aiTraining', 'images', 'inventory', 'gear', 'slideshow', 'watermark'];
const COLOURS: ColourName[] = ['accent', 'background', 'text', 'quiet', 'line'];
const MAX_EDGE = 2400;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

function list(value: unknown, key: string, where: string): Fields[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || !value.every(isObject)) throw new SiteError(`${where}: "${key}" must be a list, with a "- " before every entry`);
  return value;
}

function checkUrl(url: string, key: string, where: string): string {
  if (!/^(https?:|mailto:|\/)/.test(url)) throw new SiteError(`${where}: "${key}" address "${url}" must start with https:, mailto: or /`);
  return url;
}

/** As in MkDocs: `- About: /about/` */
function readNav(value: unknown, where: string): Link[] | undefined {
  return list(value, 'nav', where)?.map((entry) => {
    const [[title, url] = [], ...others] = Object.entries(entry);
    if (!title || typeof url !== 'string' || others.length) throw new SiteError(`${where}: every "nav" entry must look like "- About: /about/"`);
    return { title, url: checkUrl(url, 'nav', where) };
  });
}

function readSocial(value: unknown, where: string, warnings: string[]): SocialLink[] {
  return (list(value, 'social', where) ?? []).map((entry) => {
    const read = fieldReader(entry, `${where}: social`);
    for (const key of read.unknownKeys(['icon', 'link', 'name'])) warnings.push(`${where}: unknown setting "social.${key}"`);
    const [icon, link] = [read.text('icon'), read.text('link')];
    if (!link) throw new SiteError(`${where}: every "social" entry needs a link`);
    // The name is also what screen readers say for the icon.
    const fromIcon = icon?.split('/').at(-1)?.replace(/\.svg$/, '').replaceAll('-', ' ');
    const name = read.text('name') ?? (fromIcon && fromIcon[0]!.toUpperCase() + fromIcon.slice(1));
    if (!name) throw new SiteError(`${where}: every "social" entry needs an icon or a name`);
    return { name, link: checkUrl(link, 'social', where), ...(icon && { icon }) };
  });
}

/** `logo.svg` and `/logo.svg` are both the file content/static/logo.svg. */
const staticPath = (file: string): string => `/${file.replace(/^\/+/, '')}`;

function readTheme(data: Fields, where: string, warnings: string[]): Theme {
  const read = fieldReader(data, `${where}: theme`);
  for (const key of read.unknownKeys(['scheme', 'spacing', 'colors', 'font', 'logo', 'favicon', 'css'])) warnings.push(`${where}: unknown setting "theme.${key}"`);

  const colourData = read.map('colors');
  const colourReader = fieldReader(colourData, `${where}: theme.colors`);
  for (const key of colourReader.unknownKeys(COLOURS)) warnings.push(`${where}: unknown setting "theme.colors.${key}"; use ${COLOURS.join(', ')}`);
  const colors: Theme['colors'] = {};
  for (const name of COLOURS) {
    // YAML reads an unquoted # as the start of a comment, so the value is silently empty.
    if (name in colourData && colourData[name] === null) throw new SiteError(`${where}: "theme.colors.${name}" is empty; put the colour in quotes: "#e0785a"`);
    const colour = colourReader.text(name);
    if (!colour) continue;
    if (!/^(#([0-9a-f]{3}|[0-9a-f]{6})|[a-z]+|(rgb|hsl|oklch)\([\d.,%/ ]+\))$/i.test(colour)) {
      throw new SiteError(`${where}: "theme.colors.${name}" must be a colour such as "#e0785a"`);
    }
    colors[name] = colour;
  }

  const system = data.font === 'system';
  if (typeof data.font === 'string' && !system) {
    throw new SiteError(`${where}: "theme.font" must be system, for the fonts of the visitor's device, or have a line "text: ${data.font}" below it`);
  }
  const fontReader = fieldReader(system ? {} : read.map('font'), `${where}: theme.font`);
  for (const key of fontReader.unknownKeys(['text', 'heading'])) warnings.push(`${where}: unknown setting "theme.font.${key}"`);
  const font: Theme['font'] = system ? { system } : {};
  for (const name of ['text', 'heading'] as const) {
    const value = fontReader.text(name);
    if (!value) continue;
    if (/\.woff2$/i.test(value)) font[name] = staticPath(value);
    else if (/^[\p{L}\d][\p{L}\d ]*$/u.test(value)) font[name] = value;
    else throw new SiteError(`${where}: "theme.font.${name}" must be the name of a Google font, or a .woff2 file in content/static/`);
  }

  const theme: Theme = { scheme: read.choice('scheme', ['dark', 'light'] as const, 'dark'), spacing: read.choice('spacing', SPACINGS, 'tight'), colors, font };
  for (const key of ['logo', 'favicon', 'css'] as const) {
    const file = read.text(key);
    if (file) theme[key] = staticPath(file);
  }
  return theme;
}

function readAnalytics(data: Fields, where: string): Analytics | undefined {
  const read = fieldReader(data, `${where}: analytics`);
  const provider = read.choice('provider', ['simpleanalytics', 'google', 'none'] as const, 'none');
  if (provider === 'none') return undefined;
  if (provider === 'simpleanalytics') return { provider };
  const property = read.text('property');
  if (!property || !/^[A-Z]{1,3}-[A-Z0-9-]+$/i.test(property)) throw new SiteError(`${where}: "analytics.property" must be the Google measurement id, such as G-ABC1234567`);
  return { provider, property };
}

function readSlideshow(data: Fields, where: string, warnings: string[]): Slideshow {
  const read = fieldReader(data, `${where}: slideshow`);
  for (const key of read.unknownKeys(['seconds', 'transition', 'banner'])) warnings.push(`${where}: unknown setting "slideshow.${key}"`);
  const seconds = read.number('seconds') ?? 5;
  if (!(seconds >= 2 && seconds <= 60)) throw new SiteError(`${where}: "slideshow.seconds" must be from 2 to 60`);
  const banner = read.number('banner') ?? 5;
  if (!Number.isInteger(banner) || banner < 0 || banner > 20) throw new SiteError(`${where}: "slideshow.banner" must be a whole number from 0 to 20`);
  return { seconds, transition: read.choice('transition', TRANSITIONS, 'morph'), banner };
}

function readWatermark(value: unknown, where: string, warnings: string[]): Watermark | undefined {
  if (value === undefined || value === null || value === false) return undefined;
  if (!isObject(value)) throw new SiteError(`${where}: "watermark" must be a list of "key: value" lines, with at least a "text"`);
  const read = fieldReader(value, `${where}: watermark`);
  for (const key of read.unknownKeys(['text', 'position', 'font', 'italic', 'size', 'color', 'shadow', 'margin', 'opacity'])) warnings.push(`${where}: unknown setting "watermark.${key}"`);

  // YAML reads {year} without quotes as a map.
  if (isObject(value.text)) throw new SiteError(`${where}: put "watermark.text" in quotes: "{year} example.com"`);
  const text = read.text('text');
  if (!text) throw new SiteError(`${where}: "watermark.text" is required, for example "{year} example.com"`);
  if (text.length > 200) throw new SiteError(`${where}: "watermark.text" must be at most 200 characters`);
  const wrong = [...text.matchAll(/\{([^}]*)\}/g)].find(([, name]) => name !== 'year' && name !== 'author');
  if (wrong) throw new SiteError(`${where}: "watermark.text" has ${wrong[0]}; use {year} or {author}`);

  const positionText = read.text('position') ?? 'SouthEast';
  const position = POSITIONS.find((name) => name.toLowerCase() === positionText.toLowerCase());
  if (!position) throw new SiteError(`${where}: "watermark.position" must be ${POSITIONS.join(' or ')}`);

  const font = read.text('font');
  if (font && !/^[\p{L}\d][\p{L}\d ]*$/u.test(font)) throw new SiteError(`${where}: "watermark.font" must be the name of a Google font`);

  const colour = (key: 'color' | 'shadow', fallback: string): string => {
    // As in theme.colors: an unquoted # starts a comment.
    if (key in value && value[key] === null) throw new SiteError(`${where}: "watermark.${key}" is empty; put the colour in quotes: "#ffffff"`);
    const chosen = read.text(key) ?? fallback;
    try {
      if (!/^(#([0-9a-f]{3}|[0-9a-f]{6})|[a-z]+|(rgb|hsl)\([\d.,% ]+\))$/i.test(chosen)) throw new Error();
      // An unknown name would be drawn in black, without a message; sharp does refuse it.
      if (chosen !== 'none' || key === 'color') sharp({ create: { width: 1, height: 1, channels: 4, background: chosen } });
    } catch {
      throw new SiteError(`${where}: "watermark.${key}" must be a colour such as "#ffffff"${key === 'shadow' ? ', or none' : ''}`);
    }
    return chosen;
  };
  const range = (key: 'size' | 'margin' | 'opacity', fallback: number, min: number, max: number): number => {
    const number = read.number(key) ?? fallback;
    if (!(number >= min && number <= max)) throw new SiteError(`${where}: "watermark.${key}" must be from ${min} to ${max}`);
    return number;
  };
  const shadow = colour('shadow', '#000000');
  return {
    text,
    position,
    ...(font && { font }),
    ...(readSwitch(value.italic, 'watermark.italic', where) && { italic: true as const }),
    size: range('size', 2.5, 0.5, 20),
    color: colour('color', '#ffffff'),
    ...(shadow !== 'none' && { shadow }),
    margin: range('margin', 2, 0, 20),
    opacity: range('opacity', 90, 1, 100),
  };
}

/** YAML 1.2 reads on and off as texts, not as true and false. */
function readSwitch(value: unknown, key: string, where: string): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (value === true) return true;
  const text = String(value).toLowerCase();
  if (text !== 'on' && text !== 'off') throw new SiteError(`${where}: "${key}" must be on or off`);
  return text === 'on';
}

/** Which overviews may be made; without the setting all of them. */
function readInventory(value: unknown, where: string): Kind[] {
  if (value === undefined || value === null) return [...KINDS];
  if (!Array.isArray(value)) {
    try {
      return readSwitch(value, 'inventory', where) ? [...KINDS] : [];
    } catch {
      // Neither on nor off.
    }
  } else if (value.every((item) => KINDS.includes(item as Kind))) return KINDS.filter((kind) => value.includes(kind));
  throw new SiteError(`${where}: "inventory" must be off, or a list with some of these: [${KINDS.join(', ')}]`);
}

/** `on`, or the names of cameras and lenses. */
function readGear(value: unknown, where: string, warnings: string[]): GearSettings | undefined {
  if (!isObject(value)) {
    if (Array.isArray(value)) throw new SiteError(`${where}: "gear" must be on, or have lines such as "lenses:" below it`);
    return readSwitch(value, 'gear', where) ? { cameras: new Map(), names: new Map(), lenses: [] } : undefined;
  }
  const read = fieldReader(value, `${where}: gear`);
  for (const key of read.unknownKeys(['cameras', 'lenses', 'names'])) warnings.push(`${where}: unknown setting "gear.${key}"`);
  const lines = (key: string): Fields => {
    const data = value[key];
    if (data !== undefined && data !== null && !isObject(data)) throw new SiteError(`${where}: "gear.${key}" must have lines such as "name in the photo: name to show", without a "- " before them and without quotes around the whole line`);
    return read.map(key);
  };
  const names = (key: string) => new Map(Object.entries(lines(key)).map(([stored, name]): [string, string | false] => {
    if (name === false || String(name).toLowerCase() === 'off') return [stored.toLowerCase(), false];
    if ((typeof name !== 'string' && typeof name !== 'number') || name === '') throw new SiteError(`${where}: "gear.${key}" needs a name after "${stored}:", or off`);
    return [stored.toLowerCase(), String(name).trim()];
  }));
  const lenses = value.lenses ?? [];
  if (!Array.isArray(lenses)) throw new SiteError(`${where}: "gear.lenses" must be a list, with a "- " before every lens`);
  for (const lens of lenses) {
    if (typeof lens !== 'string' || !readLens(lens)?.f) throw new SiteError(`${where}: "gear.lenses" has ${JSON.stringify(lens)}; write a lens with its mm and f-number, such as "Canon 50mm f/1.8"`);
  }
  return { cameras: names('cameras'), names: names('names'), lenses: lenses.map((lens: string) => lens.trim()) };
}

export async function loadConfig(siteDir: string, file = 'site.yml'): Promise<{ config: Config; warnings: string[] }> {
  let text: string;
  try {
    text = await readFile(join(siteDir, file), 'utf8');
  } catch {
    throw new SiteError(`No ${file} found in ${siteDir}`);
  }
  const data = parseYaml(text, file);
  const read = fieldReader(data, file);
  const warnings = read.unknownKeys(KEYS).map((key) => `${file}: unknown setting "${key}"`);

  const title = read.text('title');
  if (!title) throw new SiteError(`${file}: "title" is required`);

  const baseUrl = read.text('baseUrl');
  if (!baseUrl || !URL.canParse(baseUrl) || !/^https?:/.test(baseUrl)) {
    throw new SiteError(`${file}: "baseUrl" is required, for example https://www.example.com/`);
  }

  const imageData = read.map('images');
  const widths = imageData.widths ?? [400, 800, 1600, MAX_EDGE];
  if (!Array.isArray(widths) || !widths.length || !widths.every((w) => Number.isInteger(w) && w >= 100 && w <= MAX_EDGE)) {
    throw new SiteError(`${file}: "images.widths" must be whole numbers from 100 to ${MAX_EDGE}`);
  }
  const quality = fieldReader(imageData, `${file}: images`).number('quality') ?? 80;
  if (quality < 1 || quality > 100) throw new SiteError(`${file}: "images.quality" must be from 1 to 100`);

  const author = read.text('author') ?? title;
  const nav = readNav(data.nav, file);
  const gear = readGear(data.gear, file, warnings);
  const watermark = readWatermark(data.watermark, file, warnings);
  const analytics = readAnalytics(read.map('analytics'), file);
  return {
    config: {
      title,
      description: read.text('description') ?? '',
      author,
      lang: read.text('lang') ?? 'en',
      baseUrl,
      theme: readTheme(read.map('theme'), file, warnings),
      ...(nav && { nav }),
      footer: read.text('footer') ?? `© ${author}`,
      social: readSocial(data.social, file, warnings),
      ...(analytics && { analytics }),
      head: read.text('head') ?? '',
      metadata: readSwitch(data.metadata, 'metadata', file),
      aiTraining: readSwitch(data.aiTraining, 'aiTraining', file),
      images: { widths: [...new Set(widths as number[])].sort((a, b) => a - b), quality },
      inventory: readInventory(data.inventory, file),
      ...(gear && { gear }),
      slideshow: readSlideshow(read.map('slideshow'), file, warnings),
      ...(watermark && { watermark }),
    },
    warnings,
  };
}
