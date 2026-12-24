import { constants } from 'node:fs';
import { appendFile, copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { stringify } from 'yaml';
import { pool } from './images.ts';
import { writeNewIndex } from './index.ts';
import { PHOTO_RULES } from './push.ts';
import { findEvents, IMAGE, STATIC } from './scan.ts';
import { slugify, titleCase } from './text.ts';
import { SiteError } from './types.ts';

const ROOT = join(import.meta.dirname, '..');

export type Answers = { siteDir: string; title: string; baseUrl: string; series?: string; year?: string; photosDir?: string };
export type Created = { eventDir?: string; copied: number; skipped: string[]; /** npm must still install Portfoliosis in the new site. */ install: boolean };
/** Shows a question and returns what was typed. */
export type Ask = (question: string) => Promise<string>;

/** A folder as people type it, or drag it into the terminal: with ~, quotes, or a backslash before a space. */
export function readFolder(text: string): string {
  const quoted = /^(['"])(.*)\1$/.exec(text);
  const path = quoted ? quoted[2]! : process.platform === 'win32' ? text : text.replace(/\\(.)/g, '$1');
  return resolve(path.replace(/^~(?=$|[/\\])/, () => homedir()));
}

/** `photos.example.com` becomes `https://photos.example.com/` */
export function readUrl(text: string): string {
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  const url = URL.canParse(full) ? new URL(full) : undefined;
  if (!url || !/^https?:$/.test(url.protocol) || !(url.hostname.includes('.') || url.hostname === 'localhost')) {
    throw new SiteError('This must be a web address, such as https://photos.example.com/');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/`;
}

function readName(text: string): string {
  if (!slugify(text)) throw new SiteError('This needs letters (a-z) or digits, to make a web address from');
  return text;
}

function readYear(text: string): string {
  if (!/^\d{4}$/.test(text)) throw new SiteError('This must be a year, such as 2019');
  return text;
}

const visible = async (dir: string) => (await readdir(dir, { withFileTypes: true })).filter((entry) => !entry.name.startsWith('.'));

/** What git, npm and GitHub make, and photos that were put in place already. */
const EXPECTED = /^(\..*|package(-lock)?\.json|node_modules|content|readme(\.\w+)?|licen[cs]e(\.\w+)?|wrangler\.jsonc?)$/i;

/** An existing site, and a folder that is used for something else, are never touched. */
async function checkSiteDir(siteDir: string): Promise<string> {
  const inside = relative(ROOT, siteDir);
  if (!isAbsolute(inside) && inside.split(sep)[0] !== '..') {
    throw new SiteError('Choose a folder outside that of Portfoliosis itself, so that updates leave your site alone');
  }
  const existing = await readdir(siteDir).catch((error: NodeJS.ErrnoException): string[] => {
    if (error.code === 'ENOENT') return [];
    if (error.code === 'ENOTDIR') throw new SiteError(`${siteDir} is not a folder`);
    throw error;
  });
  if (existing.includes('site.yml')) throw new SiteError(`${siteDir} already has a site; change its site.yml instead`);
  const other = existing.find((name) => !EXPECTED.test(name));
  if (other) throw new SiteError(`${siteDir} is used for something else: it has "${other}". Choose a new folder.`);
  if (siteDir === homedir()) throw new SiteError('Choose a folder below your home folder, not the home folder itself');
  return siteDir;
}

async function checkPhotosDir(dir: string): Promise<string> {
  if (!(await stat(dir).catch(() => undefined))?.isDirectory()) throw new SiteError(`There is no folder ${dir}`);
  if (!(await visible(dir)).some((entry) => entry.isFile() && IMAGE.test(entry.name))) {
    throw new SiteError(`${dir} has no JPEG, PNG, TIFF or WebP photos; photos in folders below it are not used`);
  }
  return dir;
}

/** Asks for everything a new site needs, and asks again after a mistake. Changes nothing on disk. */
export async function askAnswers(ask: Ask, say: (text: string) => void, folder?: string): Promise<Answers> {
  async function question<T>(text: string, fallback: string, check: (answer: string) => T | Promise<T>): Promise<T> {
    for (;;) {
      const answer = (await ask(`${text}${fallback && ` [${fallback}]`}: `)).trim() || fallback;
      try {
        return await check(answer);
      } catch (error) {
        if (!(error instanceof SiteError)) throw error;
        say(`  ${error.message}`);
      }
    }
  }
  const siteDir = await chooseFolder();
  const title = await question('Title of the site', 'My Photos', (text) => text);
  const baseUrl = await question('Public address; keep this one if you do not know it yet', 'https://photos.example.com/', readUrl);
  if ((await findEvents(siteDir, [])).length) return { siteDir, title, baseUrl };
  const series = await question('Name of your first series of photos, such as Iceland (Enter: I add photos later)', '', (text) => text && readName(text));
  if (!series) return { siteDir, title, baseUrl };
  const year = await question('Year of this series', String(new Date().getFullYear()), readYear);
  const photosDir = await question('Folder with the photos to copy (Enter: I add them later)', '', (text) => (text ? checkPhotosDir(readFolder(text)) : undefined));
  return { siteDir, title, baseUrl, series, year, ...(photosDir && { photosDir }) };

  /** The current folder when it can become a site, and otherwise a question. */
  async function chooseFolder(): Promise<string> {
    if (folder) return checkSiteDir(resolve(folder));
    try {
      const here = await checkSiteDir(process.cwd());
      say(`The site is made in this folder: ${here}\n`);
      return here;
    } catch (error) {
      if (!(error instanceof SiteError)) throw error;
      if ((await readdir(process.cwd())).includes('site.yml')) throw error;
    }
    return question('Folder for the new site', '~/sites/photos', (text) => checkSiteDir(readFolder(text)));
  }
}

const IGNORE = `node_modules/
.wrangler/
.cache/
.DS_Store
.env*

${PHOTO_RULES}`;

/** Files that exist already stay as they are; only .gitignore gets lines at the end. */
export async function createSite({ siteDir, title, baseUrl, series, year, photosDir }: Answers): Promise<Created> {
  await checkSiteDir(siteDir);
  await mkdir(join(siteDir, 'content', STATIC), { recursive: true });
  const write = (file: string, text: string) =>
    writeFile(join(siteDir, file), text, { flag: 'wx' }).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') return false;
      throw error;
    });
  const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const name = (slugify(basename(siteDir)) || 'photos').slice(0, 63).replace(/-+$/, '');
  await write('site.yml', `# All settings: https://github.com/pforret/portfoliosis#siteyml\n${stringify({ title, baseUrl })}`);
  const ignore = await readFile(join(siteDir, '.gitignore'), 'utf8').catch(() => '');
  const missing = IGNORE.split('\n').filter((line) => line && !ignore.split(/\r?\n/).includes(line));
  if (!ignore) await write('.gitignore', IGNORE);
  else if (missing.length) await appendFile(join(siteDir, '.gitignore'), `${ignore.endsWith('\n') ? '' : '\n'}\n${missing.join('\n')}\n`);
  const install = await write('package.json', `${JSON.stringify({
    name,
    private: true,
    scripts: Object.fromEntries(['index', 'check', 'fix', 'serve', 'build', 'push', 'deploy'].map((command) => [command, `portfoliosis ${command}`])),
    dependencies: { portfoliosis: `github:pforret/portfoliosis#semver:^${version}` },
  }, null, 2)}\n`);
  await write('wrangler.jsonc', `// Only used when the site is on Cloudflare.\n${JSON.stringify({
    name,
    compatibility_date: new Date().toISOString().slice(0, 10),
    assets: { directory: './public', not_found_handling: '404-page' },
  }, null, 2)}\n`);
  if (!series || !year) return { copied: 0, skipped: [], install };

  const eventDir = join(siteDir, 'content', year, slugify(series));
  await mkdir(eventDir, { recursive: true });
  const files = photosDir ? (await visible(photosDir)).filter((entry) => entry.isFile()).map((entry) => entry.name) : [];
  const photos = files.filter((file) => IMAGE.test(file));
  await pool(photos, (file) => copyFile(join(photosDir!, file), join(eventDir, file), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE));
  if (photos.length) await writeNewIndex(eventDir, series);
  // The folder name would lose something, such as accents.
  else if (titleCase(slugify(series)) !== series) await writeFile(join(eventDir, 'index.md'), `---\n${stringify({ title: series })}---\n`, { flag: 'wx' });
  return { eventDir, copied: photos.length, skipped: files.filter((file) => !IMAGE.test(file)), install };
}
