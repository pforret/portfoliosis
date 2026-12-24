import { mkdir, readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { askAnswers, createSite, readFolder, readUrl } from '../src/init.ts';
import { addFiles, files, makeSite, remove } from './helpers.ts';

let dir: string;
beforeEach(async () => {
  dir = await makeSite({ 'my photos/a.jpg': {}, 'my photos/B.JPG': {}, 'my photos/c.heic': 'x', 'my photos/.hidden.jpg': 'x' });
});
afterEach(() => remove(dir));

/** Answers the questions in order, and keeps what was said about mistakes. */
async function interview(typed: string[], folder?: string) {
  const said: string[] = [];
  const answers = await askAnswers(async () => {
    if (!typed.length) throw new Error('more questions than answers');
    return typed.shift()!;
  }, (text) => said.push(text), folder);
  expect(typed).toEqual([]);
  return { answers, said };
}

test('the answers become a site that builds without warnings', async () => {
  const site = join(dir, 'new', 'weddingphotos_com');
  const { answers, said } = await interview(['Yes: "mine" #1', 'example.com/photos', 'Été à Paris', '2019', `${dir}/my\\ photos `], site);
  expect(said).toEqual([]);
  expect(await createSite(answers)).toEqual({ eventDir: join(site, 'content/2019/ete-a-paris'), copied: 2, skipped: ['c.heic'], install: true });
  expect(await files(site)).toEqual(['.gitignore', ...['B.JPG', 'a.jpg', 'index.md'].map((file) => `content/2019/ete-a-paris/${file}`), 'package.json', 'site.yml', 'wrangler.jsonc']);
  expect(await readFile(join(site, 'package.json'), 'utf8')).toMatch(/"name": "weddingphotos-com"[\s\S]*"check": "portfoliosis check"[\s\S]*"fix": "portfoliosis fix"[\s\S]*"deploy": "portfoliosis deploy"[\s\S]*#semver:\^\d/);

  expect((await build(site)).warnings).toEqual([]);
  const page = await readFile(join(site, 'public/2019/ete-a-paris/index.html'), 'utf8');
  expect(page).toContain('Été à Paris');
  expect(page).toContain('https://example.com/photos/2019/ete-a-paris/');
});

test('a folder after git init and npm install is fine, and its files stay', async () => {
  const site = join(dir, 'site');
  await addFiles(site, { '.git/config': 'x', 'package.json': '{"mine":1}', 'node_modules/x/y.js': 'x', '.gitignore': 'node_modules/\nmine' });
  const { answers } = await interview(['', '', ''], site);
  expect(answers).toEqual({ siteDir: site, title: 'My Photos', baseUrl: 'https://photos.example.com/' });
  expect(await createSite(answers)).toEqual({ copied: 0, skipped: [], install: false });
  expect(await readFile(join(site, 'package.json'), 'utf8')).toBe('{"mine":1}');
  const ignore = await readFile(join(site, '.gitignore'), 'utf8');
  expect(ignore).toMatch(/^node_modules\/\nmine\n\n\.wrangler\//);
  expect(ignore.match(/node_modules/g)).toHaveLength(1);
});

test('with photos in place it only asks for the title and the address', async () => {
  const site = join(dir, 'site');
  await addFiles(site, { 'content/2026/iceland/a.jpg': {} });
  const { answers } = await interview(['', ''], site);
  await createSite(answers);
  expect((await build(site)).photos).toBe(1);
});

test('a mistake is explained and asked again, and nothing is written', async () => {
  const site = join(dir, 'site');
  await mkdir(join(dir, 'empty'));
  const { said } = await interview(['', 'nonsense', '', '!!', 'Iceland', '19', '2019', join(dir, 'none'), join(dir, 'empty'), ''], site);
  expect(said.map((text) => text.trim())).toEqual([
    expect.stringContaining('web address'), expect.stringContaining('letters'), expect.stringContaining('year'),
    expect.stringContaining('no folder'), expect.stringContaining('has no JPEG'),
  ]);
  expect(await readdir(dir)).not.toContain('site');
});

test('an existing site, a folder with other files and the generator itself are refused', async () => {
  await expect(interview([], dir)).rejects.toThrow('already has a site');
  await expect(interview([], join(dir, 'my photos'))).rejects.toThrow('used for something else');
  await expect(interview([], join(import.meta.dirname, 'x'))).rejects.toThrow('outside');
});

test('folders and addresses as people type them', () => {
  expect(readFolder('~/sites')).toBe(join(homedir(), 'sites'));
  expect(readFolder("'/a b/c'")).toBe('/a b/c');
  expect(readUrl('http://a.example.com/x/?q#h')).toBe('http://a.example.com/x/');
  for (const wrong of ['ftp://a.com', 'mailto:me@a.com x', 'a b.com']) expect(() => readUrl(wrong)).toThrow('web address');
});
