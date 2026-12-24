import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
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
  ['metadata: yes please', /"metadata" must be on or off/],
  ['metadata: { lens: true }', /"metadata" must be on or off/],
  ['inventory: tags', /"inventory" must be off, or a list/],
  ['inventory: [tags, years]', /"inventory" must be off, or a list/],
  ['aiTraining: maybe', /"aiTraining" must be on or off/],
])('%s is refused', async (text, message) => {
  await expect(load(text)).rejects.toThrow(message);
});

test.each([['', false], ['aiTraining: off', false], ['aiTraining: false', false], ['aiTraining: on', true], ['aiTraining: true', true]])('AI training: "%s" → %s', async (text, expected) => {
  const { config, warnings } = await load(text);
  expect(config.aiTraining).toBe(expected);
  expect(warnings).toEqual([]);
});

test.each([['', false], ['metadata:', false], ['metadata: off', false], ['metadata: false', false], ['metadata: on', true], ['metadata: On', true], ['metadata: true', true]])('camera data: "%s" → %s', async (text, expected) => {
  const { config, warnings } = await load(text);
  expect(config.metadata).toBe(expected);
  expect(warnings).toEqual([]);
});

describe('watermark', () => {
  test('is off by default, and needs only a text', async () => {
    expect((await load('')).config.watermark).toBeUndefined();
    expect((await load('watermark: { text: "{year} {author}" }')).config.watermark).toEqual({
      text: '{year} {author}', position: 'SouthEast', size: 2.5, color: '#ffffff', shadow: '#000000', margin: 2, opacity: 90,
    });
  });

  test('all settings, with a position in any capitals and without a shadow', async () => {
    const { config, warnings } = await load('watermark: { text: x, position: northwest, font: Abril Fatface, size: 4, color: "rgb(1 2 3)", shadow: none, margin: 0, opacity: 50, angle: 3 }');
    expect(config.watermark).toEqual({ text: 'x', position: 'NorthWest', font: 'Abril Fatface', size: 4, color: 'rgb(1 2 3)', margin: 0, opacity: 50 });
    expect(warnings).toEqual(['site.yml: unknown setting "watermark.angle"']);
  });

  test.each([
    ['watermark: hello', /at least a "text"/],
    ['watermark: { position: South }', /"watermark.text" is required/],
    ['watermark:\n  text: {year}', /in quotes/],
    ['watermark:\n  text: {year} example.com', /in quotes/],
    ['watermark: { text: "{event} x" }', /has \{event\}; use \{year\} or \{author\}/],
    ['watermark: { text: x, position: Bottom }', /NorthWest or North or .* or SouthEast/],
    ['watermark: { text: x, font: mine.woff2 }', /name of a Google font/],
    ['watermark: { text: x, color: whitish }', /must be a colour/],
    ['watermark: { text: x, color: none }', /must be a colour/],
    ['watermark:\n  text: x\n  shadow: #000', /put the colour in quotes/],
    ['watermark: { text: x, size: 50 }', /from 0.5 to 20/],
    ['watermark: { text: x, margin: -1 }', /from 0 to 20/],
    ['watermark: { text: x, opacity: 0 }', /from 1 to 100/],
  ])('%s is refused', async (text, message) => {
    await expect(load(text)).rejects.toThrow(message);
  });
});

test.each([['', 4], ['inventory: on', 4], ['inventory: off', 0], ['inventory: []', 0], ['inventory: [countries, tags]', 2]])('the overviews that may be made: %j', async (text, expected) => {
  const { config, warnings } = await load(text);
  expect(config.inventory).toHaveLength(expected);
  expect(warnings).toEqual([]);
});
