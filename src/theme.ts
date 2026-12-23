import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { googleFont } from './fonts.ts';
import { SiteError, type Config, type Theme } from './types.ts';

const FALLBACK = 'system-ui, sans-serif';
/** For a site that chooses no fonts; the labels then use the heading font. */
const DEFAULT_FONTS = { text: 'EB Garamond', heading: 'Jost' };
/**
 * What shows until these fonts arrive: fonts of the device, scaled to the same width. Otherwise a menu that just
 * fits on a phone wraps at first, and the whole page moves up when the font arrives.
 */
const STAND_INS: Record<string, { local: string[]; scale: number; fallback: string }> = {
  'EB Garamond': { local: ['Georgia', 'Gelasio'], scale: 86, fallback: 'Georgia, serif' },
  Jost: { local: ['Arial', 'Liberation Sans', 'Roboto'], scale: 93, fallback: FALLBACK },
};
/** Keep in step with style.css. */
const DEFAULTS = {
  dark: { background: '#101010', text: '#e9e9e7' },
  light: { background: '#fbfbfa', text: '#1b1b1a' },
};

export type PreparedTheme = {
  css: string;
  /** Output file → file to copy. */
  fontFiles: Map<string, string>;
  preload: string[];
  icons: Map<string, string>;
  background: string;
  warnings: string[];
};

/** Turns the settings in site.yml into CSS, font files and icons. `files` are the files in content/static/. */
export async function prepareTheme(config: Config, siteDir: string, files: Map<string, string>): Promise<PreparedTheme> {
  const { theme } = config;
  const warnings: string[] = [];
  const inStatic = (path: string, setting: string) => {
    if (!files.has(path.slice(1))) throw new SiteError(`${setting}: there is no file content/static${path}`);
  };
  for (const key of ['logo', 'favicon', 'css'] as const) if (theme[key]) inStatic(theme[key], `theme.${key}`);

  const variables = Object.entries(theme.colors).map(([name, colour]) => `--${CSS_NAMES[name as keyof typeof CSS_NAMES]}: ${colour};`);
  const fontFiles = new Map<string, string>();
  const preload = new Set<string>();
  const faces = new Map<string, string>();
  const own = Boolean(theme.font.text || theme.font.heading);
  // A site with its own text font has headings in that font too.
  const fonts: Theme['font'] = theme.font.system ? {} : own ? { text: DEFAULT_FONTS.text, ...theme.font } : DEFAULT_FONTS;
  for (const use of ['text', 'heading'] as const) {
    const name = fonts[use];
    if (!name) continue;
    if (name.startsWith('/')) {
      inStatic(name, `theme.font.${use}`);
      const family = `site-${use}`;
      // Relative to the style sheet in /assets/, so that it also works below a base path.
      faces.set(family, `@font-face { font-family: '${family}'; font-weight: 100 900; font-display: swap; src: url('..${encodeURI(name)}') format('woff2'); }`);
      preload.add(name);
      variables.push(`--font-${use}: '${family}', ${FALLBACK};`);
      continue;
    }
    const font = await googleFont(name, join(siteDir, '.cache')).catch((error: unknown) => {
      if (theme.font[use] || !(error instanceof SiteError)) throw error;
      throw new SiteError(`${error.message}\nThis is a default font. To use the fonts of the visitor's device instead, set in site.yml:\n\n  theme:\n    font: system`);
    });
    for (const { file } of font.faces) fontFiles.set(`assets/fonts/${file}`, join(font.dir, file));
    if (font.preload) preload.add(`/assets/fonts/${font.preload}`);
    faces.set(name, font.faces.map(({ weight, range, file }) =>
      `@font-face { font-family: '${name}'; font-weight: ${weight}; font-display: swap; src: url('fonts/${file}') format('woff2');${range && ` unicode-range: ${range};`} }`).join('\n'));
    const standIn = STAND_INS[name];
    if (standIn) {
      const { local, scale } = standIn;
      faces.set(`${name} stand-in`, `@font-face { font-family: '${name} stand-in'; src: ${local.map((font) => `local('${font}')`).join(', ')}; size-adjust: ${scale}%; }`);
    }
    variables.push(`--font-${use}: '${name}', ${standIn ? `'${name} stand-in', ${standIn.fallback}` : FALLBACK};`);
  }
  // Not with own fonts: a heading font made for large letters cannot be read this small.
  if (!own && !theme.font.system) variables.push('--font-label: var(--font-heading);');

  const colours = { ...DEFAULTS[theme.scheme], ...theme.colors };
  for (const name of ['text', 'quiet', 'accent'] as const) {
    const ratio = contrast(colours[name], colours.background);
    if (ratio !== undefined && ratio < 4.5 && (theme.colors[name] || theme.colors.background)) {
      warnings.push(`theme.colors: ${name} is hard to read on the background (contrast ${ratio.toFixed(1)}, should be at least 4.5)`);
    }
  }

  const icons = new Map<string, string>();
  for (const { icon } of config.social) if (icon) icons.set(icon, await loadIcon(icon, files));

  return {
    css: [...(faces.size ? [''] : []), ...faces.values(), variables.length ? `\n:root:root {\n  ${variables.join('\n  ')}\n}\n` : ''].join('\n'),
    fontFiles,
    preload: [...preload],
    icons,
    background: colours.background,
    warnings,
  };
}

const CSS_NAMES = { accent: 'accent', background: 'bg', text: 'text', quiet: 'quiet', line: 'line' } satisfies Record<keyof Theme['colors'], string>;

/** `instagram`, `fontawesome/brands/instagram` as in MkDocs, or an .svg file in content/static/. */
async function loadIcon(name: string, files: Map<string, string>): Promise<string> {
  let svg: string | undefined;
  if (name.endsWith('.svg')) {
    const source = files.get(name.replace(/^\/+/, ''));
    if (!source) throw new SiteError(`social: there is no icon file content/static/${name.replace(/^\/+/, '')}`);
    svg = await readFile(source, 'utf8');
  } else {
    const match = /^(?:fontawesome\/(brands|solid|regular)\/)?([a-z0-9-]+)$/.exec(name);
    for (const style of match ? (match[1] ? [match[1]] : ['brands', 'solid']) : []) {
      svg ??= await readFile(fileURLToPath(import.meta.resolve(`@fortawesome/fontawesome-free/svgs/${style}/${match![2]}.svg`)), 'utf8').catch(() => undefined);
    }
    if (!svg) throw new SiteError(`social: unknown icon "${name}". Find names on https://fontawesome.com/search?ic=free, or use an .svg file in content/static/.`);
  }
  const start = svg.indexOf('<svg');
  if (start < 0) throw new SiteError(`social: ${name} is not an SVG file`);
  return svg.slice(start).trim().replace('<svg', '<svg aria-hidden="true" focusable="false"');
}

/** WCAG contrast ratio of two hex colours; undefined for other notations. */
export function contrast(a?: string, b?: string): number | undefined {
  const luminance = (colour?: string) => {
    const hex = /^#(?:([0-9a-f]{6})|([0-9a-f]{3}))$/i.exec(colour ?? '');
    if (!hex) return undefined;
    const digits = hex[1] ?? [...hex[2]!].map((digit) => digit + digit).join('');
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const value = Number.parseInt(digits.slice(i, i + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [luminance(a), luminance(b)];
  if (x === undefined || y === undefined) return undefined;
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
