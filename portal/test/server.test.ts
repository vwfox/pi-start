import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const token = (sub: string) => `Bearer x.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.y`;

describe('the server', () => {
  let server: Server;
  let base: string;
  let data: string;

  beforeAll(async () => {
    data = await mkdtemp(join(tmpdir(), 'launcher-'));
    process.env.LAUNCHER_DATA = data;
    process.env.LAUNCHER_HTML = join(__dirname, '../../html');
    // the page of its own, as the build of src/page.ts leaves it
    await mkdir(join(data, 'page'));
    await writeFile(join(data, 'page/index.html'), '<!DOCTYPE html><p>eigene Seite</p>');
    await writeFile(join(data, 'page/launcher.js'), 'export {};');
    process.env.LAUNCHER_PAGE = join(data, 'page');
    const { start } = await import('../server/server.mjs');
    server = await start(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.close();
    await rm(data, { recursive: true, force: true });
  });

  it('keeps the choices per user, and none without a token', async () => {
    expect((await fetch(`${base}/api/prefs`)).status).toBe(401);
    expect((await fetch(`${base}/api/prefs`, { headers: { authorization: token('a') } })).status).toBe(404);
    const put = await fetch(`${base}/api/prefs`, { method: 'PUT', headers: { authorization: token('a') }, body: JSON.stringify({ dock: ['view:x'] }) });
    expect(put.status).toBe(204);
    expect(await (await fetch(`${base}/api/prefs`, { headers: { authorization: token('a') } })).json()).toEqual({ dock: ['view:x'] });
    expect((await fetch(`${base}/api/prefs`, { headers: { authorization: token('b') } })).status).toBe(404);
  });

  it('refuses what are no choices, and links that are no http(s)', async () => {
    const bad = (body: unknown) => fetch(`${base}/api/prefs`, { method: 'PUT', headers: { authorization: token('a') }, body: JSON.stringify(body) });
    expect((await bad([1])).status).toBe(400);
    expect((await bad({ dock: [1] })).status).toBe(400);
    expect((await bad({ links: [{ id: 'l', name: 'n', url: 'javascript:alert(1)' }] })).status).toBe(400);
  });

  it('hands out the pictures and the page, nothing above them', async () => {
    const list = await fetch(`${base}/backgrounds.json`);
    expect(list.status).toBe(200);
    expect(Array.isArray(await list.json())).toBe(true);
    expect((await fetch(`${base}/`)).headers.get('content-type')).toContain('text/html');
    expect((await fetch(`${base}/..%2F..%2Fetc%2Fpasswd`)).status).toBe(404);
    expect((await fetch(`${base}/%2e%2e/portal/package.json`)).status).toBe(404);
  });

  it('shows the launcher on a page of its own at the root, the rest from html/', async () => {
    for (const path of ['/', '/index.html']) expect(await (await fetch(`${base}${path}`)).text()).toContain('eigene Seite');
    const script = await fetch(`${base}/launcher.js`);
    expect(script.headers.get('content-type')).toContain('text/javascript');
    expect(await script.text()).toBe('export {};');
    expect((await fetch(`${base}/portal-apps.js`)).status).toBe(200);
    expect((await fetch(`${base}/fonts/manrope-latin.woff2`)).headers.get('content-type')).toBe('font/woff2');
    expect((await fetch(`${base}/page/index.html`)).status).toBe(404);
  });
});
