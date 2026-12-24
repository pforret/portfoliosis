import { parse } from 'yaml';
import { SiteError } from './types.ts';

const LETTERS: Record<string, string> = { ß: 'ss', ø: 'o', æ: 'ae', œ: 'oe', đ: 'd', ł: 'l', ı: 'i' };

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[ßøæœđłı]/g, (c) => LETTERS[c] ?? c)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function titleCase(name: string): string {
  return name
    .replace(/[-_\s]+/g, ' ')
    .trim()
    .replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase());
}

export type Fields = Record<string, unknown>;

export function parseYaml(text: string, where: string): Fields {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    const hint = /:[ \t]+\{\w+\}[ \t]*[^\s#]/.test(text) ? '\nPut a text that starts with { in quotes: "{year} example.com"' : '';
    throw new SiteError(`${where}: invalid YAML: ${(error as Error).message}${hint}`);
  }
  if (data === null || data === undefined) return {};
  if (typeof data !== 'object' || Array.isArray(data)) throw new SiteError(`${where}: expected "key: value" lines`);
  return data as Fields;
}

export const FRONT_MATTER = /^\uFEFF?---\r?\n([\s\S]*?)(?:\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function parseFrontMatter(text: string, where: string): { data: Fields; body: string } {
  const match = FRONT_MATTER.exec(text);
  if (!match) return { data: {}, body: text.trim() };
  return { data: parseYaml(match[1] ?? '', where), body: text.slice(match[0].length).trim() };
}

/** Reads typed fields and reports the file and key when something is wrong. */
export function fieldReader(data: Fields, where: string) {
  const fail = (key: string, expected: string): never => {
    throw new SiteError(`${where}: "${key}" must be ${expected}`);
  };
  const missing = (value: unknown) => value === undefined || value === null || value === '';
  return {
    text(key: string): string | undefined {
      const value = data[key];
      if (missing(value)) return undefined;
      if (typeof value !== 'string' && typeof value !== 'number') return fail(key, 'text');
      return String(value).trim();
    },
    number(key: string): number | undefined {
      const value = data[key];
      if (missing(value)) return undefined;
      return typeof value === 'number' ? value : fail(key, 'a number');
    },
    flag(key: string, fallback = false): boolean {
      const value = data[key];
      if (missing(value)) return fallback;
      return typeof value === 'boolean' ? value : fail(key, 'true or false');
    },
    choice<T extends string>(key: string, options: readonly T[], fallback: T): T {
      const value = data[key];
      if (missing(value)) return fallback;
      return options.includes(value as T) ? (value as T) : fail(key, options.join(' or '));
    },
    /** A list of short texts, or one text with commas. */
    list(key: string): string[] {
      const value = data[key];
      if (missing(value)) return [];
      const items = Array.isArray(value) ? value.filter((item) => !missing(item)) : String(value).split(',');
      if ((typeof value === 'object' && !Array.isArray(value)) || !items.every((item) => typeof item === 'string' || typeof item === 'number')) return fail(key, 'a list such as [one, two]');
      return items.map((item) => String(item).trim()).filter(Boolean);
    },
    map(key: string): Fields {
      const value = data[key];
      if (missing(value)) return {};
      return typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : fail(key, 'a list of "key: value" lines');
    },
    unknownKeys(known: readonly string[]): string[] {
      return Object.keys(data).filter((key) => !known.includes(key));
    },
  };
}
