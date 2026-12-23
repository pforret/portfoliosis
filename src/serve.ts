import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const isFile = (path: string) => stat(path).then((info) => info.isFile(), () => false);
const isFolder = (path: string) => stat(path).then((info) => info.isDirectory(), () => false);

export type Answer = { status: 200; file: string } | { status: 301; location: string } | { status: 404 };

/** The rules of GitHub Pages: /a serves a or a.html, a folder redirects to /a/, and /a.html/ does not exist. */
export async function answer(root: string, prefix: string, pathname: string): Promise<Answer> {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return { status: 404 };
  }
  if (path.includes('\0') || !path.startsWith(`${prefix}/`)) return { status: 404 };
  const file = normalize(join(root, path.slice(prefix.length)));
  if (file !== root && !file.startsWith(root + sep)) return { status: 404 };
  if (path.endsWith('/')) {
    const index = join(file, 'index.html');
    return (await isFile(index)) ? { status: 200, file: index } : { status: 404 };
  }
  if (await isFile(file)) return { status: 200, file };
  if (await isFile(`${file}.html`)) return { status: 200, file: `${file}.html` };
  if (await isFolder(file)) return { status: 301, location: `${pathname}/` };
  return { status: 404 };
}

const LIVE = '/__live';
/** Reloads the page on a message, and also when the connection comes back after a break: then the command was started again. */
const LIVE_SCRIPT = `<script>{let open;const connect=()=>{const source=new EventSource('${LIVE}');source.onopen=()=>{if(open)location.reload();open=true};source.onmessage=()=>location.reload();source.onerror=()=>{source.close();setTimeout(connect,300)}};connect()}</script>`;
const EMPTY = '<!doctype html><title>No website yet</title><p>There is no website yet; see the messages in the terminal.</p>';

const pages = new WeakMap<Server, Set<ServerResponse>>();

/** Makes all pages reload that are open in a browser. */
export function reload(server: Server): void {
  for (const page of pages.get(server) ?? []) page.write('data: reload\n\n');
}

/** With `live`, open pages listen for `reload`. The files on disk stay as they are. The prefix may change with the settings. */
export async function serve(root: string, prefix: string | (() => string), port: number, live = false): Promise<Server> {
  const open = new Set<ServerResponse>();
  const folder = normalize(root).replace(/[\\/]+$/, '');
  const server = createServer(async (request, response) => {
    // Collapsing the slashes keeps "//host" from being read as another host, here and in the redirect.
    const pathname = (request.url ?? '/').split('?')[0]!.replace(/^\/{2,}/, '/');
    if (live && pathname === LIVE) {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).write(':\n\n');
      open.add(response);
      response.on('close', () => open.delete(response));
      return;
    }
    const result = await answer(folder, typeof prefix === 'string' ? prefix : prefix(), pathname);
    if (result.status === 301) {
      response.writeHead(301, { location: result.location }).end();
      return;
    }
    const file = result.status === 200 ? result.file : join(folder, '404.html');
    response.writeHead(result.status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    if (request.method === 'HEAD') response.end();
    else if (live && extname(file) === '.html') response.end((await readFile(file, 'utf8').catch(() => EMPTY)) + LIVE_SCRIPT);
    else createReadStream(file).on('error', () => response.end()).pipe(response);
  });
  pages.set(server, open);
  await new Promise<void>((done, fail) => {
    server.once('error', fail).listen(port, '127.0.0.1', done);
  });
  return server;
}
