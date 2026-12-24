import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { answer } from '../src/serve.ts';
import { files, makeSite, read, remove, SITE } from './helpers.ts';

let dir: string;
afterEach(() => remove(dir));
const make = async (content: Parameters<typeof makeSite>[0]) => {
  dir = await makeSite(content);
  expect((await build(dir)).warnings).toEqual([]);
};
const PHOTO = { 'content/2019/alps/IMG_20190315_120000.jpg': {} };

const ALLOWED = 'User-agent: *\nAllow: /\n\nSitemap: https://photos.example.com/sitemap.xml\n';
const BLOCKED = `User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: CCBot
User-agent: meta-externalagent
Disallow: /

`;

test.each([['', BLOCKED + ALLOWED], ['aiTraining: off\n', BLOCKED + ALLOWED], ['aiTraining: on\n', ALLOWED]])('robots.txt with "%s"', async (setting, expected) => {
  await make({ ...PHOTO, 'site.yml': SITE + setting });
  expect(await read(dir, 'robots.txt')).toBe(expected);
});

test('files of the user in content/static/ are used instead', async () => {
  await make({ ...PHOTO, 'content/static/robots.txt': 'mine', 'content/static/llms.txt': 'also mine' });
  expect(await read(dir, 'robots.txt')).toBe('mine');
  expect(await read(dir, 'llms.txt')).toBe('also mine');
});

test('llms.txt of the smallest site has no empty parts', async () => {
  await make(PHOTO);
  expect(await read(dir, 'llms.txt')).toBe(`# Test

## Photos

- [Alps](https://photos.example.com/2019/alps/): 15 March 2019 · 1 photo
`);
});

test('llms.txt lists all series and pages, below a path too, where there is no robots.txt', async () => {
  await make({
    ...PHOTO,
    'site.yml': `${SITE.replace('photos.example.com/', 'user.github.io/repo/')}author: Me [you]\ndescription: |\n  Mountains in\n  every season\n`,
    'content/2019/alps/index.md': '---\ntitle: Alps [live]\nlocation: Chamonix\n---\nSome *nice* [text](/about/)\nover two lines.\n',
    'content/2020/newer/IMG_20200101_120000.jpg': {},
    'content/2020/newer/b.jpg': {},
    'content/2020/newer/hidden.jpg': {},
    'content/2020/newer/index.md': '---\ndescription: Short\nphotos:\n  hidden.jpg: { hidden: true }\n---\nNot this text\n',
    'content/2020/secret/a.jpg': {},
    'content/2020/secret/index.md': '---\ndraft: true\n---\n',
    'content/sports/2018/run/a.jpg': {},
    'content/about.md': '---\ntitle: About me\ndescription: Who I am\n---\nHello',
    'content/contact.md': '---\ntitle: Contact\n---\nHello',
  });
  const text = await read(dir, 'llms.txt');
  const base = 'https://user.github.io/repo';
  expect(text).toMatch(/^# Test\n\n> Mountains in every season\n\nPhotos by Me \\\[you\\\]\.\n\n## /);
  expect(text).toContain(`## Photos

- [Newer](${base}/2020/newer/): 1 January 2020 · 2 photos. Short
- [Alps \\[live\\]](${base}/2019/alps/): Chamonix · 15 March 2019 · 1 photo. Some nice text over two lines.
`);
  expect(text).toContain(`## Sports\n\n- [Run](${base}/sports/2018/run/): 2018 · 1 photo\n`);
  expect(text).toMatch(/\n\n## Pages\n\n(- .*\n){2}$/);
  expect(text).toContain(`- [About me](${base}/about/): Who I am\n`);
  expect(text).toContain(`- [Contact](${base}/contact/)\n`);
  expect(text).not.toMatch(/secret|hidden|undefined/i);

  const links = [...text.matchAll(/\]\(https:\/\/user\.github\.io([^)]+)\)/g)].map((match) => match[1]!);
  expect(links).toHaveLength(5);
  for (const link of links) expect((await answer(join(dir, 'public'), '/repo', link)).status).toBe(200);
  expect(await files(join(dir, 'public'))).not.toContain('robots.txt');
});
