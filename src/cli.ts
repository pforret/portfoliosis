#!/usr/bin/env node
import { join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build, type BuildResult } from './build.ts';
import { checkPhotos, DEFAULT_LEVEL, LEVELS, type Level } from './check.ts';
import { fix, planFix, type Cleaned } from './fix.ts';
import { findSite, indexSeries } from './index.ts';
import { askAnswers, createSite } from './init.ts';
import { preview } from './preview.ts';
import { showProgress } from './progress.ts';
import { describePlan, findTarget, push } from './push.ts';
import { writeReport } from './report.ts';
import { SiteError } from './types.ts';

const HELP = `Usage: portfoliosis <command> [folder] [options]

Commands
  init     make a new site in this folder, by asking questions
  index    make or update the index.md of every series: add new photos, remove deleted ones
  check    list photos that may be better removed, because they are blurry
  fix      remove deleted photos from index.md, and build with all photos made again
  serve    show the site on this computer; follows every change
  build    make the website in public/
  push     commit the site and push it, after you say yes; your host publishes public/
  deploy   build + push

The folder is that of the site, or one inside it; the default is the current folder.
"index" and "check" only do the series in that folder. "fix" only changes the index.md files
in it, but makes the photos of the whole site again.

Options
  --config <file>   settings file in the site folder (default: site.yml)
  --out <folder>    output folder in the site folder (default: public)
  --port <number>   port for serve (default: 4000, or the next free one)
  --dry-run         for index and fix: show what it would do, and change nothing
  --html            for check: show the photos on a page instead of a list
  --level <level>   for check: how blurry a photo must be to be named: worst, medium or mild
                    (default: worst; mild names the most photos)
`;

const COMMANDS = ['init', 'index', 'check', 'fix', 'serve', 'build', 'push', 'deploy'];
type Options = { configFile: string; out: string };

const count = (total: number, one: string) => `${total} ${one}${total === 1 ? '' : 's'}`;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const warn = (warnings: string[]) => warnings.forEach((warning) => console.warn(`Warning: ${warning}`));

/** `serve` shows them at another address, so there only the path is right. */
function showProtected(series: BuildResult['protected'], published: boolean): void {
  if (!series.length) return;
  console.log('\nProtected series');
  for (const { title, path, address, password, link } of series) {
    console.log(`  ${title}\n    ${published ? 'address ' : 'path    '}  ${published ? address : path}\n    password  ${password}${published ? `\n    or both   ${link}` : ''}`);
  }
  console.log('');
}

function report(result: BuildResult, published = true): void {
  warn(result.warnings);
  showProtected(result.protected, published);
  console.log(`${count(result.pages, 'page')}, ${count(result.photos, 'photo')} (${result.encoded} encoded), ${megabytes(result.bytes)}`);
}

function showError(error: NodeJS.ErrnoException): void {
  const known = error instanceof SiteError || error.code?.startsWith('ERR_PARSE_ARGS') || error.code === 'EADDRINUSE';
  console.error(known ? error.message : error);
}

/** Runs something that asks questions, and gives the keyboard back afterwards. */
async function inTerminal<T>(command: string, work: (ask: (question: string) => Promise<string>) => Promise<T>): Promise<T> {
  if (!process.stdin.isTTY) throw new SiteError(`${command} must be run in a terminal, because it asks questions`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await work((question) => terminal.question(question));
  } finally {
    terminal.close();
  }
}

async function runInit(folder?: string): Promise<void> {
  const { siteDir, show } = await inTerminal('init', async (ask) => {
    console.log('Press Enter to accept the answer between [ ]. Nothing is written until the last question.\n');
    const answers = await askAnswers(ask, console.log, folder);
    const { siteDir } = answers;
    const { eventDir, copied, skipped, install } = await createSite(answers);
    console.log(`\nThe site is in ${siteDir}`);
    if (skipped.length) warn([`not copied, only JPEG, PNG, TIFF and WebP are used: ${skipped.join(', ')}`]);
    if (copied) console.log(`Copied ${count(copied, 'photo')} to ${eventDir}`);
    else if (eventDir) console.log(`Now put your photos in ${eventDir}`);
    else console.log('Photos go in content/<year>/<name-of-series>/');
    const first = [...(relative(process.cwd(), siteDir) ? [`cd '${siteDir.replaceAll("'", "'\\''")}'`] : []), ...(install ? ['npm install'] : [])];
    console.log(`
Next${first.length ? `, after "${first.join(' && ')}"` : ''}:
  npx portfoliosis index     update the photos in index.md, for your captions
  npx portfoliosis serve     show the site while you work on it
  npx portfoliosis deploy    make the website and push it
`);
    return { siteDir, show: copied > 0 && !/^n/i.test((await ask('Show the site now? [Y/n]: ')).trim()) };
  });
  if (show) await runServe(siteDir, 'site.yml');
}

async function runIndex(siteDir: string, folder: string, dryRun: boolean): Promise<void> {
  const { results, warnings } = await indexSeries(siteDir, folder, dryRun);
  warn(warnings);
  for (const { file, created, added, removed, cover, problem } of results) {
    if (problem) warn([problem]);
    const gone = [...removed, ...(cover ? [`cover: ${cover}`] : [])];
    const parts = created ? [`${dryRun ? 'would be made' : 'made'}, with ${count(added.length, 'photo')}`] : [
      ...(added.length ? [`${dryRun ? 'would add' : 'added'} ${added.join(', ')}`] : []),
      ...(gone.length ? [`${dryRun ? 'would remove' : 'removed'} ${gone.join(', ')}`] : []),
    ];
    if (parts.length || !problem) console.log(`${file}: ${parts.join('; ') || 'complete'}`);
  }
  if (dryRun) console.log('Nothing was changed.');
}

async function runCheck(siteDir: string, folder: string, page: boolean, level: Level): Promise<void> {
  // The list itself can be piped to a file or another command.
  const { show, finish } = showProgress(process.stderr);
  const { results, checked, warnings } = await checkPhotos(siteDir, folder, show, level).finally(() => finish(true));
  warn(warnings);
  if (!page) for (const { file } of results) console.log(`${file}: maybe remove this photo, because it's too blurry`);
  console.log(results.length
    ? `${results.length} of ${count(checked, 'photo')} may be better removed. To keep one, and not see it here again, set "check: false" for it in index.md.`
    : `${count(checked, 'photo')} checked, nothing to remove`);
  if (page) console.log(pathToFileURL(await writeReport(siteDir, `${results.length} of ${count(checked, 'photo')} may be better removed`, results, level)).href);
}

async function runServe(siteDir: string, configFile: string, port?: number): Promise<void> {
  const { show, finish } = showProgress();
  await preview(siteDir, {
    configFile,
    ...(port && { port }),
    progress: show,
    built: (result) => {
      finish(true);
      report(result, false);
    },
    failed: (error) => {
      finish(false);
      showError(error as Error);
      console.error('Waiting for the next change.');
    },
    ready: (address) => console.log(`${address}  (Ctrl+C to stop)`),
  });
}

async function runBuild(siteDir: string, options: Options): Promise<void> {
  const start = performance.now();
  const result = await build(siteDir, options);
  report(result);
  console.log(`${result.outDir} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
}

async function runFix(siteDir: string, folder: string, options: Options, dryRun: boolean): Promise<void> {
  let photos = 0;
  let changed = 0;
  const cleaned = (results: Cleaned[]) => {
    for (const { file, removed, cover, problem } of results) {
      if (problem) {
        warn([problem]);
        continue;
      }
      const parts = [...(removed.length ? [count(removed.length, 'deleted photo')] : []), ...(cover ? ['the cover'] : [])];
      console.log(`${file}: ${parts.length ? `${dryRun ? 'would remove' : 'removed'} ${parts.join(' and ')}` : 'nothing to remove'}`);
      for (const name of removed) console.log(`  ${name}`);
      if (cover) console.log(`  cover: ${cover}`);
      photos += removed.length;
      if (parts.length) changed++;
    }
  };
  if (dryRun) {
    const plan = await planFix(siteDir, { ...options, folder, cleaned });
    plan.photos.forEach((file, i) => console.log(`Would rebuild ${i + 1}/${plan.photos.length}  ${file}`));
    warn(plan.warnings);
    console.log(`Nothing was changed. fix would remove ${count(photos, 'deleted photo')} from ${changed} index.md, and rebuild ${count(plan.photos.length, 'photo')}`);
    return;
  }
  const result = await fix(siteDir, {
    ...options,
    folder,
    cleaned,
    progress: (progress) => {
      if (progress.step === 'photos' && progress.file) console.log(`Rebuilt ${progress.done}/${progress.total}  ${join('content', progress.file)}  (${[...(progress.sizes ?? []), 'preview'].join(', ')})`);
    },
  });
  warn(result.warnings);
  showProtected(result.protected, true);
  console.log(`${count(photos, 'deleted photo')} removed from ${changed} index.md, ${count(result.photos, 'photo')} rebuilt, ${count(result.pages, 'page')}, ${megabytes(result.bytes)}`);
}

async function runPush(siteDir: string, options: Options, buildFirst: boolean): Promise<void> {
  const command = buildFirst ? 'deploy' : 'push';
  if (!process.stdin.isTTY) throw new SiteError(`${command} must be run in a terminal, because it asks for confirmation`);
  // Building can take long, so first see whether there is somewhere to push to.
  const target = await findTarget(siteDir);
  if (buildFirst) await runBuild(siteDir, options);
  const result = await push(target, {
    out: options.out,
    confirm: (plan) => inTerminal(command, async (ask) => {
      warn(plan.warnings);
      console.log(describePlan(plan));
      return (await ask('Commit and push this? Type yes: ')).trim().toLowerCase() === 'yes';
    }),
  });
  console.log({ pushed: 'Pushed. Your host needs a moment to show it.', unchanged: 'Nothing to push: the site has not changed.', cancelled: 'Cancelled; nothing was committed or pushed.' }[result]);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string', default: 'site.yml' },
      out: { type: 'string', default: 'public' },
      port: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      html: { type: 'boolean', default: false },
      level: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, folder] = positionals;
  if (values.help) return console.log(HELP);
  if (!command || positionals.length > 2 || !COMMANDS.includes(command)) throw new SiteError(HELP);
  if (values['dry-run'] && command !== 'index' && command !== 'fix') throw new SiteError('--dry-run is only for index and fix');
  if (values.html && command !== 'check') throw new SiteError('--html is only for check');
  if (values.level !== undefined && command !== 'check') throw new SiteError('--level is only for check');
  const level = values.level ?? DEFAULT_LEVEL;
  if (!Object.hasOwn(LEVELS, level)) throw new SiteError(`--level must be ${Object.keys(LEVELS).join(', ')}`);
  if (command === 'init') return runInit(folder);

  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new SiteError('--port must be a number from 1 to 65535');
  const siteDir = await findSite(folder ?? '.', values.config);
  const options: Options = { configFile: values.config, out: values.out };
  if (command === 'index') return runIndex(siteDir, resolve(folder ?? '.'), values['dry-run']);
  if (command === 'check') return runCheck(siteDir, resolve(folder ?? '.'), values.html, level as Level);
  if (command === 'fix') return runFix(siteDir, resolve(folder ?? '.'), options, values['dry-run']);
  if (command === 'serve') return runServe(siteDir, values.config, port);
  if (command === 'build') return runBuild(siteDir, options);
  return runPush(siteDir, options, command === 'deploy');
}

main().catch((error: NodeJS.ErrnoException) => {
  process.exitCode = 1;
  // Ctrl+C at a question.
  if (error.code === 'ABORT_ERR') console.error('\nStopped.');
  else showError(error);
});
