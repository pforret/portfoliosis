import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { build, MARKER, walk, type BuildResult } from './build.ts';
import { loadConfig } from './config.ts';
import { scanContent } from './scan.ts';
import { SiteError } from './types.ts';

const MB = 1024 * 1024;

export type DeployPlan = {
  repo: string;
  branch: string;
  address: string;
  author: string;
  added: number;
  changed: number;
  removed: number;
  /** Size of the added and changed files. */
  bytes: number;
  /** The branch does not exist yet. */
  first: boolean;
};
export type DeployOptions = { configFile?: string; out?: string; confirm: (plan: DeployPlan, built: BuildResult) => Promise<boolean> };
export type DeployResult = 'pushed' | 'unchanged' | 'cancelled';

type Git = (...args: string[]) => Promise<string>;

/**
 * Builds the site and adds it as one commit to the branch that GitHub Pages publishes.
 * Git keeps its files in .cache/deploy.git and only reads dist/. Never add a force-push here, nor a git
 * command that writes to the work tree (checkout, pull, reset --hard).
 */
export async function deploy(siteDir: string, { configFile, out = 'dist', confirm }: DeployOptions): Promise<DeployResult> {
  const { config } = await loadConfig(siteDir, configFile);
  const file = configFile ?? 'site.yml';
  if (!config.deploy) {
    throw new SiteError(`${file} does not say where to publish. Add for example:\n\ndeploy:\n  repo: git@github.com:user/repo.git\n  branch: gh-pages`);
  }
  const { repo, branch } = config.deploy;
  const built = await build(siteDir, { configFile, out });
  await refuseOriginals(siteDir, built.outDir);

  const gitDir = join(resolve(siteDir), '.cache', 'deploy.git');
  await mkdir(dirname(gitDir), { recursive: true });
  const git = makeGit(gitDir, built.outDir);
  if (!(await stat(gitDir).catch(() => undefined))) await git('init', '--quiet');

  const ref = `refs/heads/${branch}`;
  const first = !(await git('ls-remote', '--', repo, ref));
  // A branch name of our own, so that a cancelled or failed deploy leaves nothing behind.
  await git('symbolic-ref', 'HEAD', 'refs/heads/deploy');
  await git('update-ref', '-d', 'refs/heads/deploy');
  await git('read-tree', '--empty');
  if (!first) {
    await git('fetch', '--quiet', '--no-tags', '--depth=1', '--', repo, ref);
    await checkBranch(git, built.outDir, repo, branch);
    await git('update-ref', 'refs/heads/deploy', 'FETCH_HEAD');
    await git('read-tree', 'FETCH_HEAD');
  }
  // --force: the user's own global ignore rules must not leave files out.
  await git('add', '--all', '--force', '--', '.', ':(exclude,glob)**/.DS_Store');

  const changes = (await git('diff', '--cached', '--name-status', '--no-renames', '-z', ...(first ? [await emptyTree(git)] : ['HEAD']))).split('\0');
  const plan: DeployPlan = { repo, branch, address: config.baseUrl, author: '', added: 0, changed: 0, removed: 0, bytes: 0, first };
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const kind = changes[i];
    if (kind === 'D') {
      plan.removed++;
      continue;
    }
    if (kind === 'A') plan.added++;
    else plan.changed++;
    plan.bytes += (await stat(join(built.outDir, changes[i + 1]!))).size;
  }
  if (!plan.added && !plan.changed && !plan.removed) return 'unchanged';
  plan.author = (await git('var', 'GIT_AUTHOR_IDENT')).replace(/ \d+ [+-]\d+$/, '');
  if (!(await confirm(plan, built))) return 'cancelled';

  await git('commit', '--quiet', '--no-verify', '-m', `Publish ${built.photos} photos on ${built.pages} pages`);
  try {
    await git('push', '--quiet', '--', repo, `refs/heads/deploy:${ref}`);
  } catch (error) {
    if (/rejected|fetch first|non-fast-forward/.test((error as Error).message)) {
      throw new SiteError(`The branch ${branch} was changed by someone else in the meantime. Nothing was published; run deploy again.`);
    }
    throw error;
  }
  return 'pushed';
}

export const describePlan = (plan: DeployPlan): string => `
Repository  ${plan.repo}
Branch      ${plan.branch}${plan.first ? ' (new)' : ''}
Address     ${plan.address}
Author      ${plan.author}
Changes     ${plan.added} new, ${plan.changed} changed, ${plan.removed} removed; ${(plan.bytes / MB).toFixed(1)} MB
`;

const emptyTree = (git: Git) => git('hash-object', '-t', 'tree', '--stdin', '-w');

/** Leaves alone every branch that holds something else, such as the source of another website. */
async function checkBranch(git: Git, outDir: string, repo: string, branch: string): Promise<void> {
  const files = (await git('ls-tree', '--name-only', '-z', 'FETCH_HEAD')).split('\0').filter(Boolean);
  if (files.some((name) => name !== 'CNAME') && !files.includes(MARKER)) {
    throw new SiteError(`The branch ${branch} of ${repo} has files that were not made by portfoliosis. Choose another branch in site.yml.`);
  }
  if (!files.includes('CNAME')) return;
  // GitHub puts the domain of the site in this file; replacing it could take the site offline.
  const theirs = (await git('cat-file', 'blob', 'FETCH_HEAD:CNAME')).trim();
  const ours = (await readFile(join(outDir, 'CNAME'), 'utf8').catch(() => '')).trim();
  if (theirs.toLowerCase() !== ours.toLowerCase()) {
    throw new SiteError(`GitHub publishes this site at ${theirs}, but baseUrl in site.yml ${ours ? `is for ${ours}` : 'has no domain of its own'}. Make them the same first.`);
  }
}

/** Someone may have put an original in static/, which is copied unchanged. */
async function refuseOriginals(siteDir: string, outDir: string): Promise<void> {
  const hash = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
  const originals = new Map<number, string[]>();
  for (const section of await scanContent(siteDir, [])) {
    for (const photo of section.years.flatMap((year) => year.events).flatMap((event) => event.photos)) {
      const { size } = await stat(photo.source);
      originals.set(size, [...(originals.get(size) ?? []), photo.source]);
    }
  }
  for (const file of await walk(outDir)) {
    const path = join(outDir, file);
    // Only files of the same size can be equal, so nearly nothing has to be read.
    for (const source of originals.get((await stat(path)).size) ?? []) {
      if ((await hash(path)) === (await hash(source))) throw new SiteError(`${file} is an original photo, with all its metadata. Remove it from static/ before publishing.`);
    }
  }
}

function makeGit(gitDir: string, workTree: string): Git {
  // Variables such as GIT_DIR or GIT_INDEX_FILE, set inside a git hook, would point git at another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR|PREFIX|NAMESPACE)$/.test(name)));
  const settings = ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false'];
  return (...args) =>
    new Promise((done, fail) => {
      const child = execFile('git', [`--git-dir=${gitDir}`, `--work-tree=${workTree}`, ...settings, ...args], { cwd: workTree, env, maxBuffer: 256 * MB }, (error, stdout, stderr) => {
        if (!error) return done(stdout.replace(/\n$/, ''));
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fail(new SiteError('Deploying needs git, which is not installed'));
        fail(new SiteError(`git ${args[0]} failed: ${stderr.trim() || error.message}`));
      });
      child.stdin?.end();
    });
}
