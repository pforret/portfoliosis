import { cpus } from 'node:os';
import { ExifTool } from 'exiftool-vendored';
import type { LocalDate, PhotoMeta, RawGear } from './types.ts';

/** Checks the parts of a date and returns it as local text; never goes through a time zone. */
export function localDate(text: unknown): LocalDate | undefined {
  const match = /^\s*(\d{4})[-:](\d{2})[-:](\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(text ?? ''));
  return match ? fromParts(match.slice(1)) : undefined;
}

function fromParts([year, month, day, hour, minute, second]: (string | undefined)[]): LocalDate | undefined {
  const [y, m, d] = [Number(year), Number(month), Number(day)];
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return undefined;
  const date = `${year}-${month}-${day}`;
  if (hour === undefined || minute === undefined) return date;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? 0) > 59) return date;
  return `${date}T${hour}:${minute}${second === undefined ? '' : `:${second}`}`;
}

/** `TP.20170430.0013.0827.jpg`, `TP.20180430.003319.6794.jpg`, `BOSQ.20190311.125408.E01.jpg`, `IMG_20190315.jpg` */
export function dateFromFilename(file: string): LocalDate | undefined {
  const match = /(?:^|[^0-9])(\d{4})-?(\d{2})-?(\d{2})(?:[ ._T-]+(\d{2})(\d{2})(\d{2})?(?![0-9]))?(?![0-9])/.exec(file);
  return match ? fromParts(match.slice(1)) : undefined;
}

type RawTags = Record<string, unknown>;
export type FileMeta = PhotoMeta & { gear: RawGear };

const text = (value: unknown): string | undefined => {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const clean = String(value).trim();
  return clean && !/^(-+|unknown.*|n\/a|none)$/i.test(clean) ? clean : undefined;
};

/** "2018 www.example.com" or "© 2018 example.com" says who made the photo, not what is on it. */
const isCredit = (value: string): boolean =>
  /\w\.[a-z]{2,}/i.test(value) &&
  !/\p{L}/u.test(value.replace(/\b(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}\S*/gi, '').replace(/copyright|\(c\)/gi, ''));

const positive = (value: unknown): number | undefined => {
  const number = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(number) && number > 0 ? number : undefined;
};

const rawDate = (value: unknown): LocalDate | undefined =>
  localDate(typeof value === 'object' && value !== null && 'rawValue' in value ? value.rawValue : value);

export function photoMeta(tags: RawTags, file: string): PhotoMeta {
  const keywords = [tags.Keywords ?? tags.Subject ?? []].flat().map((word) => String(word).trim());
  const focal = positive(tags.FocalLength);
  const aperture = positive(tags.FNumber);
  const exposure = text(tags.ExposureTime);
  const iso = positive(tags.ISO);
  const description = text(tags.Description) ?? text(tags['Caption-Abstract']) ?? text(tags.ImageDescription);
  const fields = {
    date: rawDate(tags.DateTimeOriginal) ?? rawDate(tags.CreateDate) ?? dateFromFilename(file),
    title: text(tags.Title) ?? text(tags.ObjectName),
    // Some cameras fill in their own name as the description of every photo.
    caption: description && !/digital camera/i.test(description) && !isCredit(description) ? description : undefined,
    camera: text(tags.Model),
    lens: text(tags.LensModel) ?? text(tags.Lens),
    focalLength: focal && `${Math.round(focal * 10) / 10} mm`,
    aperture: aperture && `f/${aperture}`,
    shutter: positive(exposure) && `${exposure} s`,
    iso: iso && String(iso),
  };
  return {
    keywords: [...new Set(keywords.filter(Boolean))],
    ...(Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Omit<PhotoMeta, 'keywords'>),
  };
}

/** Everything that can say which camera and lens it was; kept apart from what the pages show. */
export function rawGear(tags: RawTags): RawGear {
  const fields = {
    make: text(tags.Make),
    model: text(tags.Model),
    lensModel: text(tags.LensModel),
    lens: text(tags.Lens),
    lensId: text(tags.LensID),
    mm: positive(tags.FocalLength),
    f: positive(tags.FNumber),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as RawGear;
}

/** Reads metadata for all files. The ExifTool process is always stopped, or the CLI would never exit. */
export async function readMetadata(files: { source: string; file: string }[]): Promise<Map<string, FileMeta>> {
  const result = new Map<string, FileMeta>();
  if (!files.length) return result;
  const exiftool = new ExifTool({ maxProcs: Math.min(4, cpus().length) });
  try {
    await Promise.all(
      files.map(async ({ source, file }) => {
        const tags = (await exiftool.read(source)) as unknown as RawTags;
        result.set(source, { ...photoMeta(tags, file), gear: rawGear(tags) });
      }),
    );
  } finally {
    await exiftool.end();
  }
  return result;
}
