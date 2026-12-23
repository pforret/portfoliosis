#!/usr/bin/env node
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { build, type BuildResult } from './build.ts';
import { loadConfig } from './config.ts';
import { deploy, describePlan } from './deploy.ts';
import { serve } from './serve.ts';
import { SiteError } from './types.ts';
import { makeUrls } from './urls.ts';

const HELP = `Usage: portfoliosis <command> <site-folder> [options]

Commands
  build    make the website in <site-folder>/dist
  serve    show the built website on this computer, the way GitHub Pages would
  deploy   build, and publish on GitHub Pages after you say yes

Options
  --config <file>   settings file in the site folder (default: site.yml)
  --out <folder>    output folder in the site folder (default: dist)
  --port <number>   port for serve (default: 4000)
  --live            for serve: open pages reload when the server starts again
`;

function report(result: BuildResult): void {
  for (const warning of result.warnings) console.warn(`Warning: ${warning}`);
  console.log(`${result.pages} pages, ${result.photos} photos (${result.encoded} encoded), ${(result.bytes / 1024 / 1024).toFixed(1)} MB`);
}

async function askYes(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new SiteError('Nothing was published: deploy must be run in a terminal, because it asks for confirmation');
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await terminal.question(question)).trim().toLowerCase() === 'yes';
  } finally {
    terminal.close();
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string', default: 'site.yml' },
      out: { type: 'string', default: 'dist' },
      port: { type: 'string', default: '4000' },
      live: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, folder] = positionals;
  if (values.help) return console.log(HELP);
  if (!command || !folder || positionals.length > 2 || !['build', 'serve', 'deploy'].includes(command)) throw new SiteError(HELP);
  const siteDir = resolve(folder);

  if (command === 'build') {
    const start = performance.now();
    const result = await build(siteDir, { configFile: values.config, out: values.out });
    report(result);
    console.log(`${result.outDir} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
    return;
  }

  if (command === 'deploy') {
    const result = await deploy(siteDir, {
      configFile: values.config,
      out: values.out,
      confirm: async (plan, built) => {
        report(built);
        console.log(describePlan(plan));
        return askYes('Publish this? Type yes: ');
      },
    });
    console.log({ pushed: 'Published. GitHub needs a few minutes to show it.', unchanged: 'Nothing to publish: the site has not changed.', cancelled: 'Cancelled; nothing was published.' }[result]);
    return;
  }

  const { config } = await loadConfig(siteDir, values.config);
  const root = resolve(siteDir, values.out);
  if (!(await stat(join(root, 'index.html')).catch(() => undefined))) throw new SiteError(`Nothing to show in ${root}; run build first`);
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SiteError('--port must be a number from 1 to 65535');
  const { prefix } = makeUrls(config.baseUrl);
  await serve(root, prefix, port, values.live);
  console.log(`http://localhost:${port}${prefix}/  (Ctrl+C to stop)`);
}

main().catch((error: NodeJS.ErrnoException) => {
  const known = error instanceof SiteError || error.code?.startsWith('ERR_PARSE_ARGS') || error.code === 'EADDRINUSE';
  console.error(known ? error.message : error);
  process.exitCode = 1;
});
