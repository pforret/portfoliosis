import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fieldReader, parseYaml, type Fields } from './text.ts';
import { SiteError, SPACINGS, TRANSITIONS, type Analytics, type ColourName, type Config, type Deploy, type Link, type Slideshow, type SocialLink, type Theme } from './types.ts';

const KEYS = ['title', 'description', 'author', 'lang', 'baseUrl', 'theme', 'nav', 'footer', 'social', 'analytics', 'head', 'images', 'slideshow', 'deploy'];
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

/** `logo.svg` and `/logo.svg` are both the file static/logo.svg. */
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

  const fontReader = fieldReader(read.map('font'), `${where}: theme.font`);
  for (const key of fontReader.unknownKeys(['text', 'heading'])) warnings.push(`${where}: unknown setting "theme.font.${key}"`);
  const font: Theme['font'] = {};
  for (const name of ['text', 'heading'] as const) {
    const value = fontReader.text(name);
    if (!value) continue;
    if (/\.woff2$/i.test(value)) font[name] = staticPath(value);
    else if (/^[\p{L}\d][\p{L}\d ]*$/u.test(value)) font[name] = value;
    else throw new SiteError(`${where}: "theme.font.${name}" must be the name of a Google font, or a .woff2 file in static/`);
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

function readDeploy(data: Fields, where: string, warnings: string[]): Deploy | undefined {
  if (!Object.keys(data).length) return undefined;
  const read = fieldReader(data, `${where}: deploy`);
  for (const key of read.unknownKeys(['repo', 'branch'])) warnings.push(`${where}: unknown setting "deploy.${key}"`);
  const repo = read.text('repo');
  const branch = read.text('branch') ?? 'gh-pages';
  if (!repo || repo.startsWith('-') || /\s|::/.test(repo)) throw new SiteError(`${where}: "deploy.repo" must be the address of a git repository, such as git@github.com:user/repo.git`);
  // The settings file may be shared, and git remembers the address.
  if (/^https?:\/\/[^/]*@/i.test(repo) || /^[a-z+]+:\/\/[^/@]*:[^/@]*@/i.test(repo)) throw new SiteError(`${where}: "deploy.repo" must not contain a password or token`);
  if (!/^[a-z0-9_][a-z0-9_./-]*$/i.test(branch) || /\.\.|\/\/|[/.]$|\.lock$/.test(branch)) throw new SiteError(`${where}: "deploy.branch" is not a valid branch name`);
  return { repo, branch };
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
  const analytics = readAnalytics(read.map('analytics'), file);
  const deploy = readDeploy(read.map('deploy'), file, warnings);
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
      images: { widths: [...new Set(widths as number[])].sort((a, b) => a - b), quality },
      slideshow: readSlideshow(read.map('slideshow'), file, warnings),
      ...(deploy && { deploy }),
    },
    warnings,
  };
}
