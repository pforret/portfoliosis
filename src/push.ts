import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MARKER, walk } from './build.ts';
import { IMAGE, STATIC } from './scan.ts';
import { SiteError } from './types.ts';

const MB = 1024 * 1024;
const MESSAGE = 'Publish the website';

export type Target = { siteDir: string; remote: string; address: string; branch: string; /** Branch at the other side. */ ref: string; first: boolean };
export type PushPlan = Target & {
  author: string;
  /** Files of the website itself, in public/. */
  website: { added: number; changed: number; removed: number; bytes: number };
  /** Everything else, such as site.yml and texts. */
  others: string[];
  /** Commits that were made before, and are published along with this. */
  waiting: number;
  warnings: string[];
};
export type PushResult = 'pushed' | 'unchanged' | 'cancelled';

type Git = (...args: string[]) => Promise<string>;

function makeGit(cwd: string): Git {
  // Variables such as GIT_DIR or GIT_INDEX_FILE, set inside a git hook, would point git at another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR|PREFIX|NAMESPACE)$/.test(name)));
  return (...args) =>
    new Promise((done, fail) => {
      execFile('git', ['-c', 'core.quotePath=false', ...args], { cwd, env, maxBuffer: 256 * MB }, (error, stdout, stderr) => {
        if (!error) return done(stdout.replace(/\n$/, ''));
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fail(new SiteError('Publishing needs git, which is not installed'));
        fail(new SiteError(`git ${args[0]} failed: ${stderr.trim() || error.message}`));
      }).stdin?.end();
    });
}

const silent = (promise: Promise<string>) => promise.catch(() => '');

/** Finds out where to push, and stops with an explanation when that is not possible. Changes nothing. */
export async function findTarget(siteDir: string): Promise<Target> {
  const git = makeGit(siteDir);
  await git('--version');
  const top = await silent(git('rev-parse', '--show-toplevel'));
  // Never commit in a repository that has more than this site.
  if (!top || (await realpath(top)) !== (await realpath(siteDir))) {
    throw new SiteError(`${siteDir} is not a git repository of its own. Make it one with "git init" in that folder.`);
  }
  const branch = await silent(git('symbolic-ref', '--quiet', '--short', 'HEAD'));
  if (!branch) throw new SiteError('Git is not on a branch now; choose one first, for example with "git switch main"');
  const remotes = (await git('remote')).split('\n').filter(Boolean);
  const own = await silent(git('config', `branch.${branch}.remote`));
  const remote = [own, 'origin', remotes.length === 1 ? remotes[0]! : ''].find((name) => name && remotes.includes(name));
  if (!remote) {
    throw new SiteError(`Git does not know where to push to. Make an empty repository, for example on GitHub, and run in ${siteDir}:\n\n  git remote add origin git@github.com:user/repo.git`);
  }
  const merge = own === remote ? await silent(git('config', `branch.${branch}.merge`)) : '';
  // Without the user name and password that an address may have.
  const address = (await git('remote', 'get-url', '--push', remote)).replace(/^([a-z+]+:\/\/)[^/@]*@/i, '$1');
  return { siteDir, remote, address, branch, ref: merge || `refs/heads/${branch}`, first: !merge };
}

/**
 * Commits the whole site, with public/, and pushes it; the host publishes public/. Original photos must stay out.
 * Never force a push here. Git's own state only changes after a yes.
 */
export async function push(target: Target, { out = 'public', confirm }: { out?: string; confirm: (plan: PushPlan) => Promise<boolean> }): Promise<PushResult> {
  const { siteDir, remote, branch, ref, first } = target;
  const git = makeGit(siteDir);
  const names = async (...args: string[]) => (await git(...args)).split('\0').filter(Boolean);
  const outDir = join(siteDir, out);
  const built = await stat(join(outDir, MARKER)).catch(() => undefined);
  if (!built) throw new SiteError(`There is no website in ${outDir} yet; run build first, or use deploy to do both`);

  const ignored = (await names('ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', out)).filter((file) => !file.endsWith('.DS_Store'));
  if (ignored.length) throw new SiteError(`Git ignores files of the website, such as ${ignored[0]}. Remove the rule for them from .gitignore.`);

  const files = await names('ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate', '-z');
  const present = await Promise.all(files.filter(isOriginal).map(async (file) => ((await stat(join(siteDir, file)).catch(() => undefined)) ? file : '')));
  const originals = present.filter(Boolean);
  if (originals.length) {
    const tracked = new Set(await names('ls-files', '--cached', '-z'));
    const committed = originals.filter((file) => tracked.has(file));
    throw new SiteError(`${originals.length} original photos would be published in the repository, such as ${originals[0]}. Add these lines to .gitignore:\n\n${PHOTO_RULES}${committed.length ? `\nThese are in git already; "git rm --cached <file>" takes a photo out and keeps the file on your computer. Earlier commits still have it.` : ''}`);
  }

  const plan: PushPlan = { ...target, author: '', website: { added: 0, changed: 0, removed: 0, bytes: 0 }, others: [], waiting: 0, warnings: [] };
  const changes = await names('status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames');
  for (const change of changes) {
    const [code, file] = [change.slice(0, 2), change.slice(3)];
    if (/U|AA|DD/.test(code)) throw new SiteError(`Git is in the middle of a merge, with conflicts in ${file}. Finish that first.`);
    if (!file.startsWith(`${out}/`)) {
      plan.others.push(file);
      continue;
    }
    const info = await stat(join(siteDir, file)).catch(() => undefined);
    if (!info) {
      plan.website.removed++;
      continue;
    }
    if (/\?|A/.test(code)) plan.website.added++;
    else plan.website.changed++;
    plan.website.bytes += info.size;
  }
  const head = await silent(git('rev-parse', '--verify', '--quiet', 'HEAD'));
  if (head) plan.waiting = Number(await git('rev-list', '--count', 'HEAD', '--not', `--remotes=${remote}`));
  if (!changes.length && !plan.waiting && !(first && head && !(await git('ls-remote', '--', remote, ref)))) return 'unchanged';

  if (await changedSince(siteDir, built.mtimeMs)) plan.warnings.push('content/ or site.yml changed after the last build; "deploy" builds first');
  plan.author = (await git('var', 'GIT_AUTHOR_IDENT')).replace(/ \d+ [+-]\d+$/, '');
  if (!(await confirm(plan))) return 'cancelled';

  if (changes.length) {
    await git('add', '--all', '--', '.');
    await git('commit', '--quiet', '-m', MESSAGE);
  }
  try {
    await git('push', '--quiet', ...(first ? ['--set-upstream'] : []), '--', remote, `refs/heads/${branch}:${ref}`);
  } catch (error) {
    if (/rejected|fetch first|non-fast-forward/.test((error as Error).message)) {
      throw new SiteError(`Not published: ${target.address} has changes that you do not have. Your own are kept in a commit. Run "git pull", and then push again.`);
    }
    throw new SiteError(`Not published, but kept in a commit; run push to try again.\n${(error as Error).message}`);
  }
  return 'pushed';
}

const isOriginal = (file: string) => IMAGE.test(file) && file.startsWith('content/') && !file.startsWith(`content/${STATIC}/`);

const EXTENSIONS = ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'webp', 'heic', 'heif', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2', 'psd'];
const anyCase = (extension: string) => extension.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
/** For the .gitignore of a site; the types in IMAGE and those that cameras and editors make. */
export const PHOTO_RULES = `# Original photos stay on your computer: make your own backup of them
${EXTENSIONS.map((extension) => `content/**/*.${anyCase(extension)}`).join('\n')}
!content/${STATIC}/**
`;

async function changedSince(siteDir: string, time: number): Promise<boolean> {
  const files = ['site.yml', ...(await walk(join(siteDir, 'content'))).map((file) => join('content', file))];
  const infos = await Promise.all(files.map((file) => stat(join(siteDir, file)).catch(() => undefined)));
  return infos.some((info) => info && info.mtimeMs > time);
}

const SHOWN = 15;

export function describePlan({ address, branch, author, website, others, waiting }: PushPlan): string {
  const { added, changed, removed, bytes } = website;
  return `
Repository  ${address}
Branch      ${branch}
Author      ${author}
Website     ${added} new, ${changed} changed, ${removed} removed; ${(bytes / MB).toFixed(1)} MB${waiting ? `\nWaiting     ${waiting} earlier commit${waiting === 1 ? '' : 's'}` : ''}${others.length ? `\nOther files ${others.slice(0, SHOWN).join('\n            ')}${others.length > SHOWN ? `\n            and ${others.length - SHOWN} more` : ''}` : ''}
`;
}
