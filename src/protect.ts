import { createCipheriv, createHmac, pbkdf2, randomBytes } from 'node:crypto';
import { access, appendFile, chmod, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { CROCKFORD } from './scan.ts';
import type { Event } from './types.ts';
import { paths } from './urls.ts';

/** In the .env of a site. */
const NAME = 'PORTFOLIOSIS_SECRET';
/** A secret of the user's own that is shorter can be guessed. */
const SHORT = 24;
/** Raise this when the encryption below changes, so that cached files are made again; change unlock.js with it. */
const RECIPE = 1;
/** Also in every locked page, for unlock.js. */
export const ROUNDS = 600_000;

/** The label keeps the uses of one key apart. */
const hmac = (key: string | Buffer, label: string, ...parts: (string | Buffer)[]): Buffer => {
  const made = createHmac('sha256', key).update(`${label}\0`);
  for (const part of parts) made.update(part);
  return made.digest();
};

const readText = (file: string) =>
  readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
const onNewLine = (text: string | undefined) => (text && !text.endsWith('\n') ? '\n' : '');

/** The secret of the site in .env; made when there is none yet. Other lines stay as they are, and git never gets the file. */
export async function loadSecret(siteDir: string, warnings: string[]): Promise<{ secret: string; made: boolean }> {
  const ignoreFile = join(siteDir, '.gitignore');
  const ignore = await readText(ignoreFile);
  if (!ignore?.split(/\r?\n/).some((line) => /^\/?(\*?\.env|\.env\*)$/.test(line.trim()))) await appendFile(ignoreFile, `${onNewLine(ignore)}.env*\n`);

  const file = join(siteDir, '.env');
  const text = await readText(file);
  const found = parseEnv(text ?? '')[NAME]?.trim();
  if (found) {
    if (found.length < SHORT) warnings.push(`${NAME} in .env is short, so the passwords of protected series can be guessed. Remove that line, and the next build makes a good one; all passwords change then.`);
    return { secret: found, made: false };
  }
  const secret = randomBytes(32).toString('base64url');
  await appendFile(file, `${onNewLine(text)}# The passwords of protected series are made with this. Keep a backup: with another secret they all change.\n${NAME}=${secret}\n`, { mode: 0o600 });
  if (text === undefined) await chmod(file, 0o600);
  return { secret, made: true };
}

/** Shows whether a website was made with this secret, without giving anything away. */
export const fingerprint = (secret: string): string => hmac(secret, 'fingerprint').toString('hex').slice(0, 16);

/** `k7f2-9xqm-4tbn-w3hd`: 80 bits, always the same for this series and secret. */
export function passwordFor(secret: string, event: Event): string {
  const bytes = hmac(secret, 'password', paths.event(event), '\0', typeof event.protected === 'string' ? event.protected : '');
  let bits = bytes.readBigUInt64BE(0) << 16n | BigInt(bytes.readUInt16BE(8));
  let text = '';
  for (let i = 0; i < 16; i++) {
    text = CROCKFORD[Number(bits & 31n)] + text;
    bits >>= 5n;
  }
  return text.match(/.{4}/g)!.join('-');
}

export type Lock = {
  /** The path of the series, without the base path of the site; also the salt. */
  series: string;
  /** Encrypts what is published under this name: 12 bytes IV, the content, 16 bytes tag. */
  seal: (name: string, content: string | Buffer) => Buffer;
  /** The same for a file, kept in the cache; returns the path of the encrypted file. */
  sealFile: (name: string, file: string, cacheDir: string) => Promise<string>;
};

export async function makeLock(event: Event, password: string): Promise<Lock> {
  const series = paths.event(event);
  const key = await promisify(pbkdf2)(password.replaceAll('-', ''), series, ROUNDS, 32, 'sha256');
  const seal: Lock['seal'] = (name, content) => {
    // The website is in git, so the same content must give the same bytes; other content never gets the same IV.
    const iv = hmac(key, 'iv', name, '\0', content).subarray(0, 12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    return Buffer.concat([iv, cipher.update(content), cipher.final(), cipher.getAuthTag()]);
  };
  return {
    series,
    seal,
    async sealFile(name, file, cacheDir) {
      // The folder of a cached photo is named after its content and settings.
      const id = hmac(key, 'cache', JSON.stringify([RECIPE, name, basename(dirname(file)), basename(file)])).toString('hex').slice(0, 24);
      const dir = join(cacheDir, `locked-${id}`);
      const sealed = join(dir, 'photo.bin');
      if (await access(sealed).then(() => true, () => false)) return sealed;
      const work = await mkdtemp(join(cacheDir, 'tmp-'));
      try {
        await writeFile(join(work, 'photo.bin'), seal(name, await readFile(file)));
        await rename(work, dir).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
        });
        return sealed;
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    },
  };
}
