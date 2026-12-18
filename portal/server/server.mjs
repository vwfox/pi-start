// The launcher's server in the portal (maho7791/portal, ADR-0008): behind the route the app store
// gives the package, /api/launcher/app/ → this server, with the prefix taken off.
//
//   GET  /backgrounds.json, /bg/…, /3d/…   the pictures of the start page (from html/ of pi-start)
//   GET  /api/prefs                       what the signed-in user chose: the apps in the bar, links
//   PUT  /api/prefs                       of their own, colours; 404 until they chose anything
//   GET  /, …                             the start page as on the Pi, with its own list of apps
//   PUT  /config/apps.json                (config/apps.json in the volume), for the route's page
//
// Who is signed in comes from the portal's token (Authorization: Bearer …): the gateway checked it
// and the permission launcher.app:use before the call got here, so the server only reads `sub`.
// Without Node packages: node:http and the file system are all it needs.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

const PORT = Number(process.env.LAUNCHER_PORT ?? 8098);
const HTML = resolve(process.env.LAUNCHER_HTML ?? 'html');
const DATA = resolve(process.env.LAUNCHER_DATA ?? '/data');
const MAX_BODY = 256 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/** The subject of a JWT, without checking it (the gateway did); undefined if there is none. */
export function subjectOf(authorization) {
  const match = /^Bearer\s+([\w-]+)\.([\w-]+)\.[\w-]*$/i.exec(authorization ?? '');
  if (!match) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(match[2], 'base64url').toString('utf-8'));
    return typeof payload.sub === 'string' && payload.sub ? payload.sub : undefined;
  } catch {
    return undefined;
  }
}

/** The file of a user's choices: a hash of the subject, so no name of a user is a file name. */
export function prefsFile(dir, subject) {
  return join(dir, 'prefs', createHash('sha256').update(subject).digest('hex') + '.json');
}

/** What may be kept as a user's choices: an object of lists and maps, nothing executable, small. */
export function validPrefs(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { dock, order, links, colors } = value;
  if (dock !== undefined && !(Array.isArray(dock) && dock.every((d) => typeof d === 'string'))) return false;
  if (order !== undefined && !(Array.isArray(order) && order.every((d) => typeof d === 'string'))) return false;
  if (links !== undefined) {
    if (!Array.isArray(links) || links.length > 200) return false;
    for (const l of links) {
      if (!l || typeof l !== 'object' || typeof l.id !== 'string' || typeof l.name !== 'string' || typeof l.url !== 'string') return false;
      if (!/^https?:\/\//i.test(l.url)) return false;
    }
  }
  if (colors !== undefined && (typeof colors !== 'object' || Array.isArray(colors))) return false;
  return true;
}

/** Writes beside and renames: a reader never sees half a file. */
async function writeAtomically(file, text) {
  await mkdir(resolve(file, '..'), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, text);
  await rename(temp, file);
}

function readBody(request) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        fail(Object.assign(new Error('zu groß'), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => ok(Buffer.concat(chunks).toString('utf-8')));
    request.on('error', fail);
  });
}

function send(response, status, body, type = 'text/plain; charset=utf-8', headers = {}) {
  response.writeHead(status, { 'content-type': type, ...headers });
  response.end(body);
}

/** A file below html/, never above it. */
async function serveStatic(response, path, method) {
  const relative = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, '');
  let file = resolve(HTML, relative || 'index.html');
  if (file !== HTML && !file.startsWith(HTML + sep)) return send(response, 404, 'nicht gefunden');
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const content = await readFile(file);
    const pictures = /^(bg|3d)[/\\]/.test(relative);
    send(response, 200, method === 'HEAD' ? undefined : content, TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', {
      'cache-control': pictures ? 'public, max-age=2592000' : 'no-cache',
    });
  } catch {
    send(response, 404, 'nicht gefunden');
  }
}

async function handle(request, response) {
  const url = new URL(request.url ?? '/', 'http://launcher');
  const path = url.pathname;
  const method = request.method ?? 'GET';

  if (path === '/api/health') return send(response, 200, 'ok');

  if (path === '/api/prefs') {
    const subject = subjectOf(request.headers.authorization);
    if (!subject) return send(response, 401, 'Ohne Anmeldung keine Einstellungen');
    const file = prefsFile(DATA, subject);
    if (method === 'GET') {
      try {
        return send(response, 200, await readFile(file), TYPES['.json'], { 'cache-control': 'no-store' });
      } catch {
        return send(response, 404, 'noch nichts gewählt');
      }
    }
    if (method === 'PUT') {
      let value;
      try {
        value = JSON.parse(await readBody(request));
      } catch (e) {
        return send(response, e.status ?? 400, e.status ? e.message : 'kein JSON');
      }
      if (!validPrefs(value)) return send(response, 400, 'keine gültigen Einstellungen');
      await writeAtomically(file, JSON.stringify(value) + '\n');
      return send(response, 204);
    }
    return send(response, 405, 'nur GET und PUT', undefined, { allow: 'GET, PUT' });
  }

  // the page of the route keeps its list of apps in the volume, as on the Pi
  if (path === '/config/apps.json') {
    const file = join(DATA, 'apps.json');
    if (method === 'PUT') {
      let list;
      try {
        list = JSON.parse(await readBody(request));
      } catch (e) {
        return send(response, e.status ?? 400, e.status ? e.message : 'kein JSON');
      }
      if (!Array.isArray(list)) return send(response, 400, 'keine Liste');
      await writeAtomically(file, JSON.stringify(list, null, 1) + '\n');
      return send(response, 204);
    }
    if (method === 'GET' || method === 'HEAD') {
      try {
        return send(response, 200, await readFile(file), TYPES['.json'], { 'cache-control': 'no-cache' });
      } catch {
        return send(response, 404, 'noch keine Liste');
      }
    }
    return send(response, 405, 'nur GET und PUT', undefined, { allow: 'GET, PUT' });
  }

  if (method !== 'GET' && method !== 'HEAD') return send(response, 405, 'nur GET', undefined, { allow: 'GET' });
  return serveStatic(response, path, method);
}

/** Starts the server; resolves with it once it listens. */
export function start(port = PORT) {
  const server = createServer((request, response) => {
    handle(request, response).catch((e) => {
      console.error(e);
      if (!response.headersSent) send(response, 500, 'Fehler im Launcher');
      else response.end();
    });
  });
  return new Promise((ok) => server.listen(port, '0.0.0.0', () => ok(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await start();
  console.log(`launcher on :${PORT}, pictures from ${HTML}, choices in ${DATA}`);
  // podman stops the pod with SIGTERM; as pid 1 node would ignore it without a handler
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
}
