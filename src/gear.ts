import { freeAddress } from './inventory.ts';
import { count } from './render/format.ts';
import type { Gear, GearLine, GearSettings, RawGear, Shown, Site } from './types.ts';

/** What the name of a lens says. A prime has the same `min` and `max`; `f` is the widest aperture. */
export type Lens = { name: string; min: number; max: number; f?: number; brand?: string; words: string[] };

const BRANDS: Record<string, string> = {
  nikkor: 'nikon', fujinon: 'fujifilm', fuji: 'fujifilm', zuiko: 'olympus', lumix: 'panasonic',
  ...Object.fromEntries(['canon', 'sigma', 'tamron', 'tokina', 'zeiss', 'nikon', 'sony', 'fujifilm', 'olympus', 'panasonic', 'leica', 'pentax', 'samyang', 'voigtlander'].map((name) => [name, name])),
};
/** Letters that only one brand uses for its lenses. */
const MOUNTS: Record<string, string> = { ef: 'canon', 'ef-s': 'canon', 'ef-m': 'canon', rf: 'canon', 'rf-s': 'canon', fe: 'sony', xf: 'fujifilm', xc: 'fujifilm' };

/** Reads `Canon EF 24-70mm f/2.8L USM`, `Tokina opera 50mm F1.4 FF` or `24.0 - 70.0 mm`. */
export function readLens(name: string): Lens | undefined {
  const mm = /(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*mm/i.exec(name);
  if (!mm || !Number(mm[1])) return undefined;
  const rest = `${name.slice(0, mm.index)} ${name.slice(mm.index + mm[0].length)}`;
  const f = /\bf\/?\s*(\d+(?:\.\d+)?)(?:-\d+(?:\.\d+)?)?/i.exec(rest);
  const words = rest
    .replace(f?.[0] ?? '', ' ')
    // How ExifTool writes the three series of Sigma.
    .replace(/\|\s*A\b/, ' art ').replace(/\|\s*C\b/, ' contemporary ').replace(/\|\s*S\b/, ' sports ')
    .toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
  const brand = words.map((word) => BRANDS[word] ?? MOUNTS[word]).find(Boolean);
  return {
    name,
    min: Number(mm[1]),
    max: Number(mm[2] ?? mm[1]),
    ...(f && { f: Number(f[1]) }),
    ...(brand && { brand }),
    words: words.filter((word) => !BRANDS[word]),
  };
}

/** Apertures are rounded in photos. */
const NEAR = 0.05;
/** A photo taken wider than a lens can open was not made with it. */
const opens = (lens: Lens, f?: number): boolean => !f || !lens.f || f >= lens.f - NEAR;
const sameZoom = (a: Lens, b: Lens): boolean => a.min === b.min && a.max === b.max;

/** Whether a lens can be the one in a text of the photo, that was taken at `f`. */
function fits(lens: Lens, text: Lens, f?: number): boolean {
  if (!sameZoom(lens, text) || (text.brand && lens.brand && text.brand !== lens.brand)) return false;
  if (!text.f) return opens(lens, f);
  return Math.abs(text.f - (lens.f ?? 0)) < NEAR && lens.words.every((word) => text.words.includes(word));
}

/** The entries with the most words, so that a full name wins over a short one. */
function mostWords(lenses: Lens[]): Lens[] {
  const most = Math.max(...lenses.map(({ words }) => words.length));
  return lenses.filter(({ words }) => words.length === most);
}

/** `name` is undefined when the photo is counted for no lens, and `among` has the lenses that it can be. */
export type Found = { name?: string; off?: true; among?: string[]; guessed?: true };

const key = (name: string): string => name.toLowerCase();
const PHONE = 8;

/**
 * Finds the lens of each photo. The list of the photographer goes first, because stored names can be wrong: lenses of
 * several brands have the same number. `LensID` of ExifTool has all of those, with " or " between them.
 */
export function findLenses(photos: RawGear[], settings: GearSettings): Found[] {
  const listed = settings.lenses.flatMap((name) => readLens(name) ?? []);
  const found: Found[] = photos.map(() => ({}));
  const known = new Map(listed.map((lens) => [key(lens.name), lens]));
  const lines = new Set<string>();
  const set = (i: number, name: string) => {
    found[i] = { name };
    lines.add(key(name));
    const lens = readLens(name);
    if (lens?.f && !known.has(key(name))) known.set(key(name), lens);
  };

  const bare: { i: number; text: Lens }[] = [];
  const nameless: number[] = [];
  photos.forEach((photo, i) => {
    const { model, lensModel, lens, lensId, f } = photo;
    const stored = [lensModel, lens, lensId].filter((name) => name !== undefined);
    const own = stored.map((name) => settings.names.get(key(name))).find((name) => name !== undefined);
    if (own === false) found[i] = { off: true };
    else if (own) set(i, own);
    if (own !== undefined) return;
    // Such as "iPhone 14 back camera 5.7mm f/1.5": built into the camera.
    if (model && stored.some((name) => key(name).startsWith(key(model)))) return;

    const answers = (lensId?.split(' or ') ?? []).flatMap((name) => readLens(name.trim()) ?? []);
    const clear = answers.filter((answer) => answer.f);
    const text = [lensModel, lens].flatMap((name) => (name && readLens(name)) || [])[0] ?? answers[0];
    if (!text) {
      const plain = lensModel ?? lens;
      if (plain && /\p{L}{3}/u.test(plain)) set(i, plain);
      else nameless.push(i);
      return;
    }
    const texts = clear.length ? clear : [text];
    let candidates = mostWords(listed.filter((entry) => texts.some((one) => fits(entry, one, f))));
    if (candidates.length > 1 && text.f) {
      const closer = candidates.filter((entry) => fits(entry, text, f));
      if (closer.length) candidates = closer;
    }
    if (candidates.length === 1) set(i, candidates[0]!.name);
    else if (candidates.length) found[i] = { among: candidates.map(({ name }) => name) };
    else if (clear.length === 1) set(i, clear[0]!.name);
    else if (text.f) set(i, text.name);
    // Only compact cameras and phones are that wide; their lens is part of the camera.
    else if (text.min >= PHONE) bare.push({ i, text });
  });

  // Photos that only say "30.0 mm" are compared with all lenses that have a full name in another photo.
  const full = [...known.values()];
  const groups = new Map<string, number[]>();
  for (const { i, text } of bare) {
    const candidates = full.filter((lens) => fits(lens, text, photos[i]!.f));
    const zoom = text.min === text.max ? `${text.min}mm` : `${text.min}-${text.max}mm`;
    if (candidates.length === 1) set(i, candidates[0]!.name);
    else if (candidates.length) found[i] = { among: candidates.map(({ name }) => name) };
    else groups.set(zoom, [...(groups.get(zoom) ?? []), i]);
  }
  for (const [zoom, group] of groups) {
    const widest = Math.min(...group.map((i) => photos[i]!.f ?? Infinity));
    for (const i of group) set(i, widest === Infinity ? zoom : `${zoom} f/${widest}`);
  }

  // A camera that never names a lens has one that cannot be changed.
  const changeable = new Set(photos.filter((_, i) => found[i]!.name).map(({ model }) => model));
  const all = [...known.values()];
  for (const i of nameless) {
    const { model, mm, f } = photos[i]!;
    if (!model || !mm || !f || !changeable.has(model)) continue;
    const candidates = all.filter((lens) => mm >= lens.min - 0.5 && mm <= lens.max + 0.5 && opens(lens, f));
    if (candidates.length === 1 && lines.has(key(candidates[0]!.name))) found[i] = { name: candidates[0]!.name, guessed: true };
  }
  // Also the names that are made here can be changed or left out.
  return found.map((one) => {
    const own = one.name === undefined ? undefined : settings.names.get(key(one.name));
    return own === undefined ? one : own === false ? { off: true } : { ...one, name: own };
  });
}

/** `FUJIFILM` and `X100F` → `Fujifilm X100F`, but `Canon EOS 40D` has its brand already. */
export function cameraName({ make, model }: RawGear): string | undefined {
  const brand = make?.split(/\s+/)[0];
  if (!model || !brand || key(model).startsWith(key(brand))) return model;
  return `${brand.length > 3 && brand === brand.toUpperCase() ? brand[0] + key(brand).slice(1) : brand} ${model}`;
}

/** A photo with its lens or camera; `dated` is false when it may not be the first or last one. */
type Use = { name: string; shown: Shown; dated: boolean };

function timeline(uses: Use[]): GearLine[] {
  const lines = new Map<string, GearLine>();
  for (const { name, shown, dated } of uses) {
    const line = lines.get(key(name)) ?? { name, total: 0, years: new Map<string, number>() };
    lines.set(key(name), line);
    line.total++;
    const date = dated && shown.photo.meta.date;
    if (!date) continue;
    line.years.set(date.slice(0, 4), (line.years.get(date.slice(0, 4)) ?? 0) + 1);
    if (!line.first || date < line.first.photo.meta.date!) line.first = shown;
    if (!line.last || date > line.last.photo.meta.date!) line.last = shown;
  }
  const start = ({ first }: GearLine) => first?.photo.meta.date ?? '9999';
  return [...lines.values()].sort((a, b) => (start(a) < start(b) ? -1 : start(a) > start(b) ? 1 : a.name.localeCompare(b.name, 'en', { numeric: true })));
}

/** The cameras and lenses of all published photos, in order of first use; undefined when site.yml does not ask for it. */
export function makeGear({ config, sections, pages, warnings }: Omit<Site, 'gear'>): Gear | undefined {
  const settings = config.gear;
  if (!settings) return undefined;
  const all: Shown[] = sections.flatMap(({ years }) => years.flatMap(({ events }) => events.flatMap((event) => event.photos.map((photo) => ({ event, photo })))));
  const used = all.flatMap((shown) => (shown.photo.gear ? [{ shown, raw: shown.photo.gear }] : []));

  const cameras = used.flatMap(({ shown, raw }): Use[] => {
    const name = cameraName(raw);
    const own = name && (settings.cameras.get(key(raw.model!)) ?? settings.cameras.get(key(name)));
    return !name || own === false ? [] : [{ name: own || name, shown, dated: true }];
  });
  const found = findLenses(used.map(({ raw }) => raw), settings);
  const lenses = used.flatMap(({ shown }, i): Use[] => {
    const { name, guessed } = found[i]!;
    return name === undefined ? [] : [{ name, shown, dated: !guessed }];
  });
  warnUnclear(used.map(({ raw }) => raw), found, warnings);
  if (!cameras.length && !lenses.length) {
    warnings.push('There is no page /gear/, because no photo says which camera or lens it was made with');
    return undefined;
  }
  freeAddress({ sections, pages }, 'gear', 'the page with cameras and lenses', 'remove "gear:" from site.yml');
  return { cameras: timeline(cameras), lenses: timeline(lenses) };
}

/** Once for each stored name and camera, however many photos there are. */
function warnUnclear(photos: RawGear[], found: Found[], warnings: string[]): void {
  const unclear = new Map<string, { stored: string; camera?: string; among: Set<string>; total: number }>();
  found.forEach(({ among }, i) => {
    if (!among) return;
    const { lensModel, lens, lensId } = photos[i]!;
    const stored = (lensModel ?? lens ?? lensId)!;
    const camera = cameraName(photos[i]!);
    const id = `${camera}|${stored}`;
    const group = unclear.get(id) ?? { stored, ...(camera && { camera }), among: new Set<string>(), total: 0 };
    unclear.set(id, group);
    group.total++;
    for (const name of among) group.among.add(name);
  });
  for (const { stored, camera, among, total } of unclear.values()) {
    const names = [...among];
    warnings.push(`Gear: the lens "${stored}" of ${count(total, 'photo')}${camera ? ` with the ${camera}` : ''} can be ${names.map((name) => `"${name}"`).join(' or ')}, so it is not counted. If it is always the same one, add this under "gear:" in site.yml, with the right lens:\n  names:\n    ${stored}: ${names[0]}`);
  }
}
