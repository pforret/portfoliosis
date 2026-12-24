import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Country } from './types.ts';

const PACKAGE = dirname(fileURLToPath(import.meta.resolve('flag-icons/package.json')));
const FLAGS = join(PACKAGE, 'flags', '4x3');

/** They have a flag, but are not a country. */
const OTHERS = ['eu', 'un', 'xx', 'pc'];
/** Names that people use and Intl does not. */
const NAMES: Record<string, string> = {
  USA: 'us', 'United States of America': 'us', 'Great Britain': 'gb', England: 'gb-eng', Scotland: 'gb-sct', Wales: 'gb-wls', 'Northern Ireland': 'gb-nir',
  'Czech Republic': 'cz', Turkey: 'tr', Holland: 'nl', 'The Netherlands': 'nl', Macedonia: 'mk', Burma: 'mm', 'Ivory Coast': 'ci', Swaziland: 'sz',
};

/** Not slugify(): that leaves nothing of a name in Greek or Japanese. */
const key = (name: string): string =>
  name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('&', ' and ').replace(/['’.]/g, '').replace(/[\s-]+/g, ' ').trim();

export type Countries = {
  /** Finds a country by its name in English or in the language of the site. */
  byName: (name: string) => Country | undefined;
  /** By its code of two letters, such as `AR`. The name is then in the language of the site. */
  byCode: (code: string) => Country | undefined;
};

/** Starts from the files, because Intl also knows the codes of countries that are gone. */
export async function loadCountries(lang: string): Promise<Countries> {
  const codes = (await readdir(FLAGS)).map((file) => file.replace(/\.svg$/, '')).filter((code) => /^[a-z]{2}$/.test(code) && !OTHERS.includes(code));
  const found = new Map(Object.entries(NAMES).map(([name, code]) => [key(name), code]));
  for (const language of ['en', lang]) {
    for (const style of ['long', 'short'] as const) {
      const names = new Intl.DisplayNames([language], { type: 'region', style, fallback: 'none' });
      for (const code of codes) {
        const name = names.of(code.toUpperCase());
        if (name && !found.has(key(name))) found.set(key(name), code);
      }
    }
  }
  const own = new Intl.DisplayNames([lang], { type: 'region' });
  return {
    byName(name) {
      const code = found.get(key(name));
      return code ? { name, code } : undefined;
    },
    byCode(text) {
      const code = text.toLowerCase();
      return codes.includes(code) ? { name: own.of(code.toUpperCase()) ?? text, code } : undefined;
    },
  };
}

/** Adds the flags of these countries to the files of the website, and returns their folder; the version makes browsers fetch new ones. */
export async function copyFlags(countries: Country[], copies: Map<string, string>): Promise<string> {
  const { version } = JSON.parse(await readFile(join(PACKAGE, 'package.json'), 'utf8')) as { version: string };
  const folder = `assets/flags-${version}/`;
  for (const { code } of countries) if (code) copies.set(`${folder}${code}.svg`, join(FLAGS, `${code}.svg`));
  return `/${folder}`;
}
