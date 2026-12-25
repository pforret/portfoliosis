import { readFile } from 'node:fs/promises';
import opentype from 'opentype.js';
import sharp from 'sharp';
import { escape } from './render/html.ts';
import { SiteError, type Config, type Event, type Photo, type Watermark } from './types.ts';

/** Raise this when the drawing below changes, so that cached files with a watermark are made again. */
export const DRAWING = 1;
/** In pixels; smaller text cannot be read. */
const MIN_SIZE = 12;
const MEASURE = 40;

/** The watermark of one photo: its text is filled in, and its font is ready for use. */
export type Mark = Watermark & { font: string };

const SYSTEM_FONT = 'sans-serif';
const fonts = new Map<string, opentype.Font>();
const fontKey = (family: string, italic = false) => (italic ? `${family} italic` : family);

/**
 * Makes a font file available for drawing. Its letters are drawn as shapes: with sharp's own text a font
 * depends on the system, is silently replaced when it is missing, and cannot change while `serve` runs.
 */
export async function loadFont(family: string, file: string, italic = false): Promise<void> {
  const key = fontKey(family, italic);
  if (fonts.has(key)) return;
  const data = await readFile(file);
  try {
    fonts.set(key, opentype.parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
  } catch (error) {
    throw new SiteError(`Cannot read the font "${family}" in ${file}: ${(error as Error).message}. Remove this file to download it again.`);
  }
}

/** The Google font to draw with; a font file of the user's own cannot be used for this. */
export function markFont({ watermark, theme }: Config): string | undefined {
  return watermark?.font ?? (theme.font.text?.startsWith('/') ? undefined : theme.font.text);
}

export function markFor(config: Config, event: Event, photo: Photo): Mark | undefined {
  if (!config.watermark || photo.unmarked) return undefined;
  const values: Record<string, string> = { year: photo.meta.date?.slice(0, 4) ?? event.year, author: config.author };
  const text = config.watermark.text.replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all);
  return { ...config.watermark, text, font: markFont(config) ?? SYSTEM_FONT };
}

/** The text as SVG, starting at x on the line y. */
function letters({ text, font: family, italic }: Mark, size: number, x: number, y: number, style: string): string {
  if (family === SYSTEM_FONT) return `<text x="${x}" y="${y}" font-size="${size}" font-family="${SYSTEM_FONT}"${italic ? ' font-style="italic"' : ''} ${style}>${escape(text)}</text>`;
  const font = fonts.get(fontKey(family, italic));
  if (!font) throw new Error(`the font "${fontKey(family, italic)}" is not loaded`);
  const missing = [...text].find((letter) => letter.trim() && !font.charToGlyphIndex(letter));
  if (missing) throw new Error(`the font "${family}" of the watermark has no "${missing}"; choose another watermark.font in site.yml`);
  return `<path d="${font.getPath(text, x, y, size).toPathData(2)}" ${style}/>`;
}

/** Draws the text with its shadow, cut to its real size. */
async function draw(mark: Mark, size: number, room: number) {
  const { color, shadow, opacity } = mark;
  const pad = Math.ceil(size);
  const blur = size * 0.08;
  const filter = shadow ? `<filter id="s" x="-10%" y="-50%" width="120%" height="200%"><feDropShadow dx="${blur / 2}" dy="${blur / 2}" stdDeviation="${blur}" flood-color="${escape(shadow)}"/></filter>` : '';
  const style = `fill="${escape(color)}" opacity="${opacity / 100}"${shadow ? ' filter="url(#s)"' : ''}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(room) + 2 * pad}" height="${4 * pad}">${filter}${letters(mark, size, pad, Math.round(2.5 * pad), style)}</svg>`;
  const { data, info } = await sharp(Buffer.from(svg)).trim({ threshold: 0 }).png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

/** The drawn text and its place, for a photo of this size. */
export async function overlay(mark: Mark, width: number, height: number): Promise<{ input: Buffer; left: number; top: number }> {
  const edge = Math.max(width, height);
  const margin = Math.min(Math.round((edge * mark.margin) / 100), Math.floor((Math.min(width, height) - 1) / 2));
  const [maxWidth, maxHeight] = [width - 2 * margin, height - 2 * margin];
  const measured = await draw(mark, MEASURE, mark.text.length * MEASURE * 1.5);
  // Slightly less than fits, because letters do not grow in exact steps.
  const size = Math.min(Math.max((edge * mark.size) / 100, MIN_SIZE), (0.97 * MEASURE * maxWidth) / measured.width, (0.97 * MEASURE * maxHeight) / measured.height);
  let drawn = await draw(mark, size, (measured.width * size * 1.2) / MEASURE);
  if (drawn.width > maxWidth || drawn.height > maxHeight) {
    const { data, info } = await sharp(drawn.input).resize({ width: maxWidth, height: maxHeight, fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
    drawn = { input: data, width: info.width, height: info.height };
  }
  const place = (free: number, start: boolean, end: boolean) => (start ? margin : end ? free - margin : Math.round(free / 2));
  const { position } = mark;
  return {
    input: drawn.input,
    left: place(width - drawn.width, position.endsWith('West'), position.endsWith('East')),
    top: place(height - drawn.height, position.startsWith('North'), position.startsWith('South')),
  };
}
