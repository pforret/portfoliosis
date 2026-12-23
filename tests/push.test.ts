import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { build } from '../src/build.ts';
import { createSite } from '../src/init.ts';
import { describePlan, findTarget, push, type PushPlan } from '../src/push.ts';
import { addFiles, files, remove } from './helpers.ts';

let top: string;
let site: string;
let remote: string;
let plans: PushPlan[];
const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
const git = (...args: string[]) => run(site, ...args);
const publish = async (answer = true) => push(await findTarget(site), { confirm: async (plan) => (plans.push(plan), answer) });
const published = () => run(remote, 'ls-tree', '-r', '--name-only', '-z', 'main').split('\0').filter(Boolean).sort();

beforeEach(async () => {
  for (const role of ['AUTHOR', 'COMMITTER']) {
    vi.stubEnv(`GIT_${role}_NAME`, 'Test');
    vi.stubEnv(`GIT_${role}_EMAIL`, 'test@example.com');
  }
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  plans = [];
  top = await mkdtemp(join(tmpdir(), 'portfoliosis-push-'));
  [site, remote] = [join(top, 'site'), join(top, 'remote')];
  await mkdir(site);
  await mkdir(remote);
  run(remote, 'init', '-q', '--bare', '-b', 'main');
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', remote);
  await createSite({ siteDir: site, title: 'Test', baseUrl: 'https://photos.example.com/' });
  await addFiles(site, { 'content/2026/x/A.JPG': {}, 'content/2026/x/index.md': 'Hi', 'content/static/logo.png': 'x', 'node_modules/y.js': 'x' });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await remove(top);
});

test('publishes the website and the texts, but no originals; then only changes', async () => {
  await build(site);
  expect(await publish()).toBe('pushed');
  const website = (await files(join(site, 'public'))).map((file) => `public/${file}`);
  expect(published()).toEqual(['.gitignore', 'content/2026/x/index.md', 'content/static/logo.png', 'package.json', 'site.yml', 'wrangler.jsonc', ...website].sort());
  expect(plans[0]).toMatchObject({ first: true, website: { added: website.length, changed: 0, removed: 0 }, author: 'Test <test@example.com>', warnings: [] });
  expect(describePlan(plans[0]!)).toContain('site.yml');
  expect(await publish()).toBe('unchanged');
  expect(plans).toHaveLength(1);

  await rm(join(site, 'content/2026/x/A.JPG'));
  await addFiles(site, { 'content/2026/x/b.jpg': { colour: '#123456' } });
  await build(site);
  expect(await publish()).toBe('pushed');
  expect(plans[1]!.website.removed).toBeGreaterThan(0);
  expect(run(remote, 'rev-list', '--count', 'main')).toBe('2');
});

test('without a yes git stays as it was; an old build gives a warning', async () => {
  await build(site);
  await utimes(join(site, 'site.yml'), new Date(), new Date(Date.now() + 5000));
  expect(await publish(false)).toBe('cancelled');
  expect(plans[0]!.warnings).toEqual([expect.stringContaining('after the last build')]);
  expect(git('ls-files')).toBe('');
});

test('commits that were made by hand are pushed too', async () => {
  await build(site);
  git('add', '-A');
  git('commit', '-qm', 'mine');
  expect(await publish()).toBe('pushed');
  expect(plans[0]!.waiting).toBe(1);
  expect(run(remote, 'log', '--format=%s', 'main')).toBe('mine');
});

test('changes of somebody else are never overwritten', async () => {
  await build(site);
  await publish();
  const theirs = run(remote, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'theirs');
  run(remote, 'update-ref', 'refs/heads/main', theirs);
  await writeFile(join(site, 'readme.md'), 'x');
  await expect(publish()).rejects.toThrow(/git pull/);
  expect(run(remote, 'rev-parse', 'main')).toBe(theirs);
});

test('originals are refused when .gitignore lets them through, and so is a website that git ignores', async () => {
  await build(site);
  const rules = await readFile(join(site, '.gitignore'), 'utf8');
  await writeFile(join(site, '.gitignore'), 'node_modules/\n.cache/\n');
  await expect(publish()).rejects.toThrow(/1 original photos.*A\.JPG[\s\S]*content\/\*\*/);
  await writeFile(join(site, '.gitignore'), `${rules}*.webp\n`);
  await expect(publish()).rejects.toThrow(/Git ignores files of the website/);
  expect(plans).toEqual([]);
});

test('explains what is missing', async () => {
  await expect(publish()).rejects.toThrow(/run build first/);
  git('remote', 'remove', 'origin');
  await expect(publish()).rejects.toThrow(/git remote add origin/);
  await expect(findTarget(join(site, 'content'))).rejects.toThrow(/repository of its own/);
  await expect(findTarget(top)).rejects.toThrow(/git init/);
});
