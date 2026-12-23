import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { REASONS, type Checked } from './check.ts';
import { pool } from './images.ts';
import { html, raw, type Html } from './render/html.ts';

/** Large enough to judge a photo on a sharp screen; a click opens the original. */
const EDGE = 900;

const STYLE = `
:root { color-scheme: dark; }
body { margin: 0; padding: 24px; background: #161616; color: #eee; font: 16px/1.5 system-ui, sans-serif; }
h1, h2 { font-weight: 600; line-height: 1.2; }
h2 { margin: 48px 0 4px; }
p { margin: 0 0 16px; color: #aaa; }
a { color: inherit; }
ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr)); gap: 24px; margin: 0; padding: 0; list-style: none; }
img { display: block; width: 100%; height: 420px; object-fit: contain; background: #0c0c0c; }
li span { display: block; margin-top: 6px; overflow-wrap: anywhere; font-size: 14px; }
li small { color: #aaa; }
`;

/**
 * Makes one page with the photos that may be better removed, grouped by reason, and returns its file.
 * In .cache/, because it is only for the owner; the photos are in the page itself.
 */
export async function writeReport(siteDir: string, title: string, results: Checked[]): Promise<string> {
  const pictures = new Map<string, string>();
  await pool(results, async ({ file }) => {
    const small = await sharp(join(siteDir, file)).autoOrient().resize({ width: EDGE, height: EDGE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    pictures.set(file, `data:image/webp;base64,${small.toString('base64')}`);
  });

  const groups = REASONS.map(({ name, worst }) => ({ name, photos: results.filter(({ reasons }) => reasons.includes(name)).sort((a, b) => worst(a.values) - worst(b.values)) })).filter(({ photos }) => photos.length);
  const photo = (name: string, { file, reasons }: Checked): Html => {
    const others = reasons.filter((reason) => reason !== name);
    // From .cache/ to the original.
    const original = `../${file.split('/').map(encodeURIComponent).join('/')}`;
    return html`
<li><a href="${original}" target="_blank"><img src="${pictures.get(file)}" alt="" loading="lazy"></a><span>${file}${others.length > 0 && html`<br><small>also ${others.join(' and ')}</small>`}</span></li>`;
  };
  const page = html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${raw(STYLE)}</style>
</head>
<body>
<h1>${title}</h1>
${groups.length ? html`<p>Click on a photo for the original. To keep one, and not see it here again, set "check: false" for it in the index.md of its folder.</p>` : html`<p>Nothing to remove.</p>`}
${groups.map(({ name, photos }) => html`<section>
<h2>Maybe remove, because it's ${name} (${photos.length})</h2>
<p>The clearest cases first.</p>
<ul>${photos.map((item) => photo(name, item))}
</ul>
</section>
`)}</body>
</html>
`;
  const file = join(siteDir, '.cache', 'check.html');
  await mkdir(join(siteDir, '.cache'), { recursive: true });
  await writeFile(file, `<!doctype html>\n${page}`);
  return file;
}
