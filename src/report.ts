import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { DEFAULT_LEVEL, LEVELS, type Checked, type Level } from './check.ts';
import { pool } from './images.ts';
import { html, raw, type Html } from './render/html.ts';

/** The page of `check --html`, in the site folder. */
export const REPORT = join('.cache', 'check.html');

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
li label { display: flex; gap: 10px; padding: 8px 0; overflow-wrap: anywhere; font-size: 14px; cursor: pointer; }
li input { flex: none; width: 20px; height: 20px; margin: 0; accent-color: #e5484d; }
li small { color: #aaa; }
li:has(:checked) img { outline: 3px solid #e5484d; }
.command { position: sticky; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 48px -24px -24px; padding: 12px 24px; background: #262626; border-top: 1px solid #444; font-size: 14px; }
.command input, .command button { padding: 6px 10px; border: 1px solid #666; border-radius: 4px; background: #161616; color: inherit; font: inherit; }
.command input, .command pre { font-family: ui-monospace, Menlo, Consolas, monospace; }
.command button:enabled { cursor: pointer; }
.command button:disabled { opacity: .5; }
.command pre { flex: 1 0 100%; box-sizing: border-box; max-height: 7.5em; margin: 0; padding: 8px 10px; overflow: auto; background: #0c0c0c; white-space: pre-wrap; overflow-wrap: anywhere; user-select: all; -webkit-user-select: all; }
`;

/** Keeps the command at the bottom equal to the checked photos. */
const SCRIPT = `
const boxes = [...document.querySelectorAll('li input')];
const [name, line, button, total] = ['input', 'pre', 'button', 'output'].map((tag) => document.querySelector('.command ' + tag));
// In single quotes a shell changes nothing; a quote itself goes outside them.
const quote = (path) => "'" + path.replaceAll("'", "'\\\\''") + "'";
function update() {
  const files = boxes.filter((box) => box.checked).map((box) => box.value);
  line.textContent = [name.value.trim(), ...files.map(quote)].join(' ');
  total.textContent = files.length + (files.length === 1 ? ' photo' : ' photos') + ' checked';
  button.disabled = !files.length;
  button.textContent = 'Copy';
}
for (const box of boxes) box.addEventListener('change', update);
name.addEventListener('input', update);
button.addEventListener('click', () => {
  getSelection().selectAllChildren(line);
  button.textContent = document.execCommand('copy') ? 'Copied' : 'Selected: now copy it';
});
update();
`;

/**
 * Makes one page with the photos that may be too blurry, the blurriest first, and returns its file.
 * In .cache/, because it is only for the owner; the photos are in the page itself.
 */
export async function writeReport(siteDir: string, title: string, results: Checked[], level: Level = DEFAULT_LEVEL): Promise<string> {
  const pictures = new Map<string, string>();
  await pool(results, async ({ file }) => {
    const small = await sharp(join(siteDir, file)).autoOrient().resize({ width: EDGE, height: EDGE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    pictures.set(file, `data:image/webp;base64,${small.toString('base64')}`);
  });

  const photos = [...results].sort((a, b) => a.values.sharpness - b.values.sharpness);
  const photo = ({ file, values }: Checked): Html => {
    // From .cache/ to the original.
    const original = `../${file.split('/').map(encodeURIComponent).join('/')}`;
    return html`
<li><a href="${original}" target="_blank"><img src="${pictures.get(file)}" alt="" loading="lazy"></a><label><input type="checkbox" value="${resolve(siteDir, file)}" autocomplete="off"><span>${file}<br><small>sharpness ${values.sharpness.toFixed(2)}</small></span></label></li>`;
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
${photos.length ? html`<p>Click on a photo for the original. Check the photos that you want to remove, and copy the command at the bottom to a terminal. To keep one, and not see it here again, set "check: false" for it in the index.md of its folder.</p>` : html`<p>Nothing to remove.</p>`}
${photos.length > 0 && html`<section>
<h2>Maybe remove, because it's too blurry (${photos.length})</h2>
<p>Named here: sharpness below ${LEVELS[level]}. The blurriest first.</p>
<ul>${photos.map(photo)}
</ul>
</section>
`}${photos.length > 0 && html`<div class="command">
<label>Command <input value="rm" size="12" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
<button type="button" disabled>Copy</button>
<output></output>
<pre></pre>
</div>
<script>${raw(SCRIPT)}</script>
`}</body>
</html>
`;
  const file = join(siteDir, REPORT);
  await mkdir(join(siteDir, '.cache'), { recursive: true });
  await writeFile(file, `<!doctype html>\n${page}`);
  return file;
}
