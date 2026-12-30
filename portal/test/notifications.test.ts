import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeNotification, Notifications, isFor } from '../server/notifications.mjs';
import { parseEvents, ordered, remaining, type Notification } from '../src/notifications';
import { byDay, dayOf, stateOf } from '../src/inbox';

const jwt = (claims: Record<string, unknown>) => `Bearer x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;

describe('a notification', () => {
  it('takes title, text, urgency and duration, and the duration by urgency without one', () => {
    const n = makeNotification({ title: ' Waschmaschine ', message: 'fertig', urgency: 'HIGH' }, { now: 1000, id: 'n1', sender: 'washer' });
    expect(n).toEqual({ id: 'n1', title: 'Waschmaschine', message: 'fertig', urgency: 'high', duration: 30, created: 1000, expires: 31_000, sender: 'washer' });
    expect(makeNotification({ title: 't' }, { now: 0 }).duration).toBe(10);
    expect(makeNotification({ title: 't', urgency: 'critical' }, { now: 0 }).duration).toBe(0);
    expect(makeNotification({ title: 't', duration: '0' }, { now: 0 }).expires).toBe(24 * 3600 * 1000);
    expect(makeNotification({ title: 't', duration: 5, urgency: 'low' }, { now: 0 }).duration).toBe(5);
  });

  it('refuses what a sender got wrong', () => {
    expect(() => makeNotification({ title: '  ' })).toThrow('title is required');
    expect(() => makeNotification({ title: 't', urgency: 'loud' })).toThrow('urgency');
    expect(() => makeNotification({ title: 't', duration: -1 })).toThrow('duration');
    expect(() => makeNotification({ title: 't', duration: 1.5 })).toThrow('duration');
    expect(() => makeNotification({ title: 't', duration: 'bald' })).toThrow('duration');
    expect(() => makeNotification({ title: 't', duration: 86_401 })).toThrow('duration');
  });

  it('keeps plain text only, and not too much of it', () => {
    const n = makeNotification({ title: 'a\u0000b\u001b[31m' + 'x'.repeat(200), message: 'Zeile 1\nZeile 2' });
    expect(n.title).toMatch(/^ab\[31mx+$/);
    expect(n.title.length).toBe(120);
    expect(n.message).toBe('Zeile 1\nZeile 2');
  });

  it('is for everybody, or for one user by subject or user name', () => {
    expect(isFor({ id: 'x' }, undefined)).toBe(true);
    expect(isFor({ user: 'u-1' }, { sub: 'u-1' })).toBe(true);
    expect(isFor({ user: 'Anna' }, { sub: 'u-1', name: 'anna' })).toBe(true);
    expect(isFor({ user: 'anna' }, { sub: 'u-2', name: 'bert' })).toBe(false);
    expect(isFor({ user: 'anna' }, undefined)).toBe(false);
  });

  it('runs out, and the oldest goes when too many are open', async () => {
    let now = 0;
    const store = new Notifications({ now: () => now });
    store.add({ title: 'kurz', duration: 1 });
    now = 2000;
    expect(store.list()).toEqual([]);
    for (let i = 0; i < 101; i++) store.add({ title: `n${i}`, duration: 0 });
    const titles = store.list().map((n: { title: string }) => n.title);
    expect(titles.length).toBe(100);
    expect(titles).not.toContain('n0');
    store.close();
  });
});

describe('the history', () => {
  it('keeps every notification, newest first, with when it was taken back, and only for whom it is', () => {
    let now = 1000;
    const store = new Notifications({ now: () => now });
    const a = store.add({ title: 'a', duration: 1 });
    now = 2000;
    const b = store.add({ title: 'b', user: 'bert' });
    now = 3000;
    const c = store.add({ title: 'c', duration: 0 });
    store.dismiss(c);
    now = 10_000;
    const list = store.history({ sub: 'u', name: 'anna' });
    expect(list.map((n: Notification) => n.id)).toEqual([c, a]);
    expect(list[0].dismissed).toBe(3000);
    expect(list[1].dismissed).toBeUndefined();
    expect(store.history({ sub: 'x', name: 'bert' }).map((n: Notification) => n.id)).toEqual([c, b, a]);
    store.close();
  });

  it('forgets after 30 days and keeps at most 300', () => {
    let now = 0;
    const store = new Notifications({ now: () => now });
    store.add({ title: 'alt' });
    now = 31 * 24 * 3600 * 1000;
    for (let i = 0; i < 305; i++) store.add({ title: `n${i}`, duration: 1 });
    const list = store.history(undefined);
    expect(list.length).toBe(300);
    expect(list.at(-1).title).toBe('n5');
    store.close();
  });

  it('outlives a restart in the volume, and with it the ones still open', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'launcher-history-'));
    const file = join(dir, 'notifications.json');
    let now = 1000;
    const first = new Notifications({ now: () => now, file });
    const open = first.add({ title: 'offen', duration: 0 });
    const gone = first.add({ title: 'zurück', duration: 0 });
    first.dismiss(gone);
    first.close();
    expect(JSON.parse(await readFile(file, 'utf-8'))).toHaveLength(2);
    now = 5000;
    const second = new Notifications({ now: () => now, file });
    expect(second.list(undefined).map((n: Notification) => n.id)).toEqual([open]);
    expect(second.history(undefined).map((n: Notification) => n.id)).toEqual([gone, open]);
    second.close();
    await rm(dir, { recursive: true, force: true });
  });
});

describe('the server', () => {
  let server: Server & { notify: Server; closeAllConnections?: () => void };
  let page: string;
  let service: string;
  let data: string;

  beforeAll(async () => {
    data = await mkdtemp(join(tmpdir(), 'launcher-'));
    process.env.LAUNCHER_DATA = data;
    process.env.LAUNCHER_HTML = join(__dirname, '../../html');
    const { start } = await import('../server/server.mjs');
    server = (await start(0)) as unknown as Server & { notify: Server; closeAllConnections?: () => void };
    page = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    service = `http://127.0.0.1:${(server.notify.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    server.close();
    await rm(data, { recursive: true, force: true });
  });

  const notify = (query: Record<string, string>, authorization?: string) =>
    fetch(`${service}/notify?${new URLSearchParams(query)}`, { method: 'POST', headers: authorization ? { authorization } : {} });

  it('takes notifications on its own port, as the DDSR operation notify', async () => {
    const r = await notify({ title: 'Hallo', message: 'Welt', urgency: 'low', duration: '20' }, jwt({ sub: 's', azp: 'app-washer' }));
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/plain');
    const id = await r.text();
    const list = await (await fetch(`${page}/api/notifications`, { headers: { authorization: jwt({ sub: 'a' }) } })).json();
    expect(list).toContainEqual(expect.objectContaining({ id, title: 'Hallo', message: 'Welt', urgency: 'low', duration: 20, sender: 'app-washer' }));
    const dismissed = await fetch(`${service}/dismiss?id=${id}`, { method: 'POST' });
    expect(await dismissed.text()).toBe('true');
    expect(await (await fetch(`${service}/dismiss?id=${id}`, { method: 'POST' })).text()).toBe('false');
  });

  it('answers a fault of the sender with 400 and the reason', async () => {
    const r = await notify({ title: 't', urgency: 'loud' });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain('urgency');
    expect((await notify({ message: 'ohne Titel' })).status).toBe(400);
    expect((await fetch(`${service}/notify?title=x`)).status).toBe(405);
  });

  it('hands each user their history', async () => {
    const id = await (await notify({ title: 'Verlauf', user: 'anna' })).text();
    const mine = await (await fetch(`${page}/api/notifications/history`, { headers: { authorization: jwt({ sub: 'u-1', preferred_username: 'anna' }) } })).json();
    expect(mine[0]).toMatchObject({ id, title: 'Verlauf' });
    const other = await (await fetch(`${page}/api/notifications/history`, { headers: { authorization: jwt({ sub: 'u-2', preferred_username: 'bert' }) } })).json();
    expect(other.map((n: Notification) => n.id)).not.toContain(id);
    expect((await fetch(`${page}/api/notifications/history`)).status).toBe(401);
  });

  it('offers nothing of the service on the port of the page, and no notifications without a token', async () => {
    expect((await fetch(`${page}/notify?title=x`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${page}/api/notifications`)).status).toBe(401);
    expect((await fetch(`${service}/api/notifications`)).status).toBe(404);
  });

  it('streams them to the pages: first what is open, then each new one and each dismissal, only to whom they are for', async () => {
    const id0 = await (await notify({ title: 'vorher', duration: '0' })).text();
    const ctl = new AbortController();
    const r = await fetch(`${page}/api/notifications/stream`, { headers: { authorization: jwt({ sub: 'u-1', preferred_username: 'anna' }) }, signal: ctl.signal });
    expect(r.headers.get('content-type')).toContain('text/event-stream');
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const queue: Array<{ event: string; data: string }> = [];
    const next = async () => {
      while (!queue.length) {
        const { value } = await reader.read();
        const { events, rest } = parseEvents(buffer + value);
        buffer = rest;
        queue.push(...events);
      }
      return queue.shift()!;
    };
    const snapshot = await next();
    expect(snapshot.event).toBe('snapshot');
    expect(JSON.parse(snapshot.data).map((n: Notification) => n.id)).toContain(id0);
    expect(await next()).toEqual({ event: 'messages', data: '[]' }); // the persistent ones, messages.test.ts

    await notify({ title: 'für bert', user: 'bert' });
    const mine = await (await notify({ title: 'für anna', user: 'anna', urgency: 'critical' })).text();
    const e1 = await next();
    expect(e1.event).toBe('notification');
    expect(JSON.parse(e1.data)).toMatchObject({ id: mine, title: 'für anna', urgency: 'critical', duration: 0 });
    expect(JSON.parse(e1.data).user).toBeUndefined();

    await fetch(`${service}/dismiss?id=${mine}`, { method: 'POST' });
    const e2 = await next();
    expect(e2.event).toBe('dismiss');
    expect(JSON.parse(e2.data)).toEqual({ id: mine, dismissed: expect.any(Number) });
    ctl.abort();
  });
});

describe('the page', () => {
  it('reads Server-Sent Events, also when they come in pieces', () => {
    const a = parseEvents('retry: 5000\n\nevent: snapshot\ndata: []\n\n: beat\n\nevent: notification\nda');
    expect(a.events).toEqual([{ event: 'snapshot', data: '[]' }]);
    const b = parseEvents(a.rest + 'ta: {"id":"1"}\r\n\r\n');
    expect(b.events).toEqual([{ event: 'notification', data: '{"id":"1"}' }]);
    expect(b.rest).toBe('');
  });

  it('counts down, and keeps one without duration', () => {
    const n = { id: '1', title: 't', urgency: 'normal', duration: 10, created: 0, expires: 10_000 } as Notification;
    expect(remaining(n, 4000)).toBe(6000);
    expect(remaining(n, 11_000)).toBe(0);
    expect(remaining({ ...n, duration: 0 }, 99_999_999)).toBe(Infinity);
  });

  it('shows urgent ones first, then the newest', () => {
    const n = (id: string, urgency: Notification['urgency'], created: number) => ({ id, title: id, urgency, duration: 5, created, expires: 0 }) as Notification;
    expect(ordered([n('a', 'low', 3), n('b', 'critical', 1), n('c', 'normal', 2), n('d', 'normal', 4)]).map((x) => x.id)).toEqual(['b', 'd', 'c', 'a']);
  });
});

describe('the page of all notifications', () => {
  const n = (id: string, created: number, extra: Partial<Notification> = {}) =>
    ({ id, title: id, urgency: 'normal', duration: 10, created, expires: created + 10_000, ...extra }) as Notification;
  const now = new Date(2026, 11, 30, 12, 0).getTime();

  it('names the days', () => {
    expect(dayOf(now - 3600_000, now)).toBe('Heute');
    expect(dayOf(new Date(2026, 11, 29, 23, 59).getTime(), now)).toBe('Gestern');
    expect(dayOf(new Date(2026, 11, 24, 9).getTime(), now)).toBe('Donnerstag, 24. Dezember');
  });

  it('lists the newest first, by day', () => {
    const groups = byDay([n('a', now - 26 * 3600_000), n('b', now - 60_000), n('c', now - 120_000)], now);
    expect(groups.map((g) => [g.day, g.items.map((x) => x.id)])).toEqual([
      ['Heute', ['b', 'c']],
      ['Gestern', ['a']],
    ]);
  });

  it('tells open, run out and taken back apart', () => {
    expect(stateOf(n('a', now - 1000), now)).toBe('open');
    expect(stateOf(n('a', now - 60_000), now)).toBe('over');
    expect(stateOf(n('a', now - 1000, { dismissed: now }), now)).toBe('dismissed');
  });
});
