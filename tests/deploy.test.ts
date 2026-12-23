import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { build } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { deploy, describePlan, type DeployPlan } from '../src/deploy.ts';
import { addFiles, files, makeSite, remove, SITE } from './helpers.ts';

const PHOTO = 'content/portfolio/2019/gent/a.jpg';
let site: string;
let remote: string;
let plans: DeployPlan[];

const git = (...args: string[]) => execFileSync('git', [`--git-dir=${remote}`, ...args], { encoding: 'utf8' }).trim();
const settings = (extra = '', base = SITE) => `${base}deploy: { repo: ${JSON.stringify(remote)} }\n${extra}`;
const publish = (answer = true) => deploy(site, { confirm: async (plan) => (plans.push(plan), answer) });

/** Puts a branch in the remote repository, as if somebody else made it. */
async function foreign(content: Record<string, string>): Promise<void> {
  const work = await mkdtemp(join(tmpdir(), 'portfoliosis-foreign-'));
  for (const [name, text] of Object.entries(content)) await writeFile(join(work, name), text);
  const run = (...args: string[]) => execFileSync('git', ['-C', work, ...args], { stdio: 'pipe' });
  run('init', '-q', '-b', 'gh-pages');
  run('add', '-A', '-f');
  run('commit', '-q', '-m', 'foreign');
  run('push', '-q', remote, 'gh-pages');
  await remove(work);
}

beforeEach(async () => {
  for (const role of ['AUTHOR', 'COMMITTER']) {
    vi.stubEnv(`GIT_${role}_NAME`, 'Test');
    vi.stubEnv(`GIT_${role}_EMAIL`, 'test@example.com');
  }
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  plans = [];
  remote = await mkdtemp(join(tmpdir(), 'portfoliosis-remote-'));
  execFileSync('git', ['init', '-q', '--bare', remote]);
  site = await makeSite({ [PHOTO]: { tags: { Artist: 'me' } }, 'site.yml': settings() });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await remove(site);
  await remove(remote);
});

test('the first deploy publishes exactly the built site, the next adds one commit', async () => {
  expect(await publish()).toBe('pushed');
  const dist = await files(join(site, 'dist'));
  expect(git('ls-tree', '-r', '--name-only', 'gh-pages').split('\n').sort()).toEqual(dist);
  expect(plans[0]).toMatchObject({ first: true, added: dist.length, changed: 0, removed: 0, author: 'Test <test@example.com>' });
  expect(plans[0]!.bytes).toBeGreaterThan(1000);
  expect(describePlan(plans[0]!)).toContain('gh-pages (new)');
  const first = git('rev-parse', 'gh-pages');

  await addFiles(site, { [PHOTO.replace('a.jpg', 'b.jpg')]: { colour: '#123456' } });
  expect(await publish()).toBe('pushed');
  expect(git('rev-parse', 'gh-pages^')).toBe(first);
  expect(git('rev-list', '--count', 'gh-pages')).toBe('2');
  expect(plans[1]).toMatchObject({ first: false, removed: 0 });
  expect(plans[1]!.added).toBeGreaterThan(0);

  await rm(join(site, PHOTO));
  expect(await publish()).toBe('pushed');
  expect(plans[2]!.removed).toBeGreaterThan(0);
  expect(git('ls-tree', '-r', '--name-only', 'gh-pages').split('\n').sort()).toEqual(await files(join(site, 'dist')));
  expect(await files(join(site, 'dist'))).not.toContain('.git');
});

test('no changes: no question and no commit, also from a fresh copy of the site', async () => {
  await publish();
  expect(await publish()).toBe('unchanged');
  await rm(join(site, '.cache/deploy.git'), { recursive: true });
  expect(await publish()).toBe('unchanged');
  expect(plans).toHaveLength(1);
  expect(git('rev-list', '--count', 'gh-pages')).toBe('1');
});

test('without a yes nothing is published, and the next time works', async () => {
  expect(await publish(false)).toBe('cancelled');
  expect(git('branch')).toBe('');
  expect(await publish()).toBe('pushed');
});

test('the ignore rules of the user do not leave files out', async () => {
  const ignore = join(site, 'ignore');
  await writeFile(ignore, '*.webp\n.nojekyll\n');
  await writeFile(join(site, 'gitconfig'), `[core]\n excludesFile = ${ignore}\n`);
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(site, 'gitconfig'));
  await publish();
  await writeFile(join(site, 'dist/.DS_Store'), 'x');
  const published = git('ls-tree', '-r', '--name-only', 'gh-pages');
  expect(published).toContain('.webp');
  expect(published).toContain('.nojekyll');
  expect(await publish()).toBe('unchanged');
});

test('a branch with something else is refused and stays as it is', async () => {
  await foreign({ '_config.yml': 'jekyll' });
  const before = git('rev-parse', 'gh-pages');
  await expect(publish()).rejects.toThrow(/not made by portfoliosis/);
  expect(git('rev-parse', 'gh-pages')).toBe(before);
  expect(plans).toEqual([]);
});

test('the domain that was set on GitHub is never dropped', async () => {
  await foreign({ CNAME: 'www.example.org\n' });
  await expect(publish()).rejects.toThrow(/www\.example\.org.*photos\.example\.com/);
  await writeFile(join(site, 'site.yml'), settings('', SITE.replace('photos.example.com', 'www.example.org')));
  expect(await publish()).toBe('pushed');
});

test('a push that somebody else overtook is not forced', async () => {
  await publish();
  await addFiles(site, { [PHOTO.replace('a.jpg', 'b.jpg')]: { colour: '#123456' } });
  let theirs = '';
  const late = deploy(site, {
    confirm: async () => {
      theirs = git('commit-tree', 'gh-pages^{tree}', '-p', 'gh-pages', '-m', 'theirs');
      git('update-ref', 'refs/heads/gh-pages', theirs);
      return true;
    },
  });
  await expect(late).rejects.toThrow(/run deploy again/);
  expect(git('rev-parse', 'gh-pages')).toBe(theirs);
});

test('an original photo in static/ is not published', async () => {
  await mkdir(join(site, 'static'));
  await copyFile(join(site, PHOTO), join(site, 'static/header.jpg'));
  await expect(publish()).rejects.toThrow(/header\.jpg is an original photo/);
  expect(git('branch')).toBe('');
});

test('without a deploy block it explains what to add', async () => {
  await writeFile(join(site, 'site.yml'), SITE);
  await expect(publish()).rejects.toThrow(/Add for example:\n\ndeploy:/);
  await build(site);
  expect(await readFile(join(site, 'dist/CNAME'), 'utf8')).toBe('photos.example.com\n');
});

describe('settings', () => {
  const load = async (text: string) => {
    await writeFile(join(site, 'site.yml'), SITE + text);
    return loadConfig(site);
  };
  test('defaults', async () => {
    const { config, warnings } = await load('deploy: { repo: "git@github.com:user/repo.git" }');
    expect(config.deploy).toEqual({ repo: 'git@github.com:user/repo.git', branch: 'gh-pages' });
    expect(config.slideshow).toEqual({ seconds: 5, transition: 'morph', banner: 5 });
    expect(warnings).toEqual([]);
    expect((await load('slideshow: { speed: 3 }')).warnings).toEqual(['site.yml: unknown setting "slideshow.speed"']);
  });
  test.each([
    ['deploy: { branch: x }', /deploy\.repo/],
    ['deploy: { repo: "--upload-pack=evil" }', /deploy\.repo/],
    ['deploy: { repo: "ext::sh -c evil" }', /deploy\.repo/],
    ['deploy: { repo: "https://user:secret@github.com/a/b.git" }', /password or token/],
    ['deploy: { repo: "https://ghp_secret@github.com/a/b.git" }', /password or token/],
    ['deploy: { repo: "git@github.com:a/b.git", branch: "-f" }', /branch name/],
    ['deploy: { repo: "git@github.com:a/b.git", branch: "+main" }', /branch name/],
    ['slideshow: { seconds: 1 }', /from 2 to 60/],
    ['slideshow: { transition: spin }', /morph or fade or black or blur or none/],
    ['slideshow: { banner: 2.5 }', /whole number/],
  ])('%s is refused', async (text, message) => {
    await expect(load(text)).rejects.toThrow(message);
  });
});
