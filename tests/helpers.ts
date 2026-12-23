import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ExifTool } from 'exiftool-vendored';
import sharp from 'sharp';

export type PhotoSpec = { width?: number; height?: number; colour?: string; tags?: Record<string, unknown> };

export const SITE = 'title: Test\nbaseUrl: https://photos.example.com/\nimages: { widths: [100, 200, 400] }\n';

/** Makes a site in a temporary folder: text files as strings, photos as specs. */
export async function makeSite(files: Record<string, string | PhotoSpec>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'portfoliosis-'));
  await addFiles(dir, { 'site.yml': SITE, ...files });
  return dir;
}

export async function addFiles(dir: string, files: Record<string, string | PhotoSpec>): Promise<void> {
  let exiftool: ExifTool | undefined;
  try {
    for (const [name, spec] of Object.entries(files)) {
      const path = join(dir, name);
      await mkdir(dirname(path), { recursive: true });
      if (typeof spec === 'string') {
        await writeFile(path, spec);
        continue;
      }
      await photo(spec).toFile(path);
      if (spec.tags) {
        exiftool ??= new ExifTool({ maxProcs: 1 });
        const args = Object.entries(spec.tags).flatMap(([tag, value]) => [value].flat().map((item) => `-${tag.replace(/#$/, '')}=${item}`));
        await exiftool.write(path, {}, { writeArgs: ['-overwrite_original', '-n', ...args] });
      }
    }
  } finally {
    await exiftool?.end();
  }
}

export const photo = ({ width = 300, height = 200, colour = '#8a4b2f' }: PhotoSpec) =>
  sharp({ create: { width, height, channels: 3, background: colour } }).jpeg();

export const read = (dir: string, file: string) => readFile(join(dir, 'public', file), 'utf8');

export async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1)).sort();
}

export const remove = (dir: string) => rm(dir, { recursive: true, force: true });
