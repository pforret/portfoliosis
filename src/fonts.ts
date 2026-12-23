import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { slugify } from './text.ts';
import { SiteError } from './types.ts';

type Face = { weight: string; range: string; file: string };
export type Font = { family: string; faces: Face[]; dir: string; preload?: string };

/** Google sends the compact woff2 format only to browsers that it knows. */
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/**
 * Downloads a Google font once and keeps it in the cache, so that the site can publish the files
 * itself: visitors never connect to Google, and there is no extra server to wait for.
 */
export async function googleFont(family: string, cacheDir: string, get: typeof fetch = fetch): Promise<Font> {
  const slug = slugify(family);
  const dir = join(cacheDir, 'fonts', slug);
  try {
    return { ...(JSON.parse(await readFile(join(dir, 'font.json'), 'utf8')) as Omit<Font, 'dir'>), dir };
  } catch {
    // Not cached yet.
  }

  const download = async (url: string): Promise<Response> => {
    let response: Response;
    try {
      response = await get(url, { headers: { 'user-agent': BROWSER }, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      throw new SiteError(`Cannot download the font "${family}": ${(error as Error).message}. This needs internet access once; after that the font is kept in .cache/.`);
    }
    if (response.status === 400) throw new SiteError(`Google Fonts has no font "${family}". Check the exact name on https://fonts.google.com, capitals included.`);
    if (!response.ok) throw new SiteError(`Cannot download the font "${family}": Google answered ${response.status}`);
    return response;
  };

  const css = await (await download(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replaceAll('%20', '+')}:wght@400;700&display=swap`)).text();
  const files = new Map<string, string>();
  const faces: Face[] = [];
  let preload: string | undefined;
  for (const [, subset, body] of css.matchAll(/(?:\/\*\s*([^*]+?)\s*\*\/\s*)?@font-face\s*{([^}]*)}/g)) {
    const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/.exec(body!)?.[1];
    if (!url) continue;
    const weight = /font-weight:\s*([\d ]+)/.exec(body!)?.[1]?.trim() ?? '400';
    const range = /unicode-range:\s*([^;]+)/.exec(body!)?.[1]?.trim() ?? '';
    const file = files.get(url) ?? `${slug}-${files.size + 1}.woff2`;
    files.set(url, file);
    faces.push({ weight, range, file });
    if (subset === 'latin' && weight === '400') preload = file;
  }
  if (!faces.length) throw new SiteError(`Google Fonts sent no usable files for "${family}"`);

  const work = `${dir}.${process.pid}.tmp`;
  try {
    await mkdir(work, { recursive: true });
    await Promise.all([...files].map(async ([url, file]) => writeFile(join(work, file), Buffer.from(await (await download(url)).arrayBuffer()))));
    const font = { family, faces, ...(preload && { preload }) };
    await writeFile(join(work, 'font.json'), JSON.stringify(font));
    await rm(dir, { recursive: true, force: true });
    await rename(work, dir);
    return { ...font, dir };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
