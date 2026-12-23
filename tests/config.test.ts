import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { makeSite, remove, SITE } from './helpers.ts';

let site: string;
beforeAll(async () => {
  site = await makeSite({});
});
afterAll(() => remove(site));
const load = async (text: string) => {
  await writeFile(join(site, 'site.yml'), SITE + text);
  return loadConfig(site);
};

test('defaults, and a warning for unknown settings', async () => {
  const { config, warnings } = await load('');
  expect(config.slideshow).toEqual({ seconds: 5, transition: 'morph', banner: 5 });
  expect(warnings).toEqual([]);
  expect((await load('slideshow: { speed: 3 }')).warnings).toEqual(['site.yml: unknown setting "slideshow.speed"']);
  expect((await load('deploy: { repo: x }')).warnings).toEqual(['site.yml: unknown setting "deploy"']);
});

test.each([
  ['slideshow: { seconds: 1 }', /from 2 to 60/],
  ['slideshow: { transition: spin }', /morph or fade or black or blur or none/],
  ['slideshow: { banner: 2.5 }', /whole number/],
])('%s is refused', async (text, message) => {
  await expect(load(text)).rejects.toThrow(message);
});
