import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contractXmi, MESSAGES, NOTIFICATIONS, ownerOf, providerXmi, valueEvent } from '../server/ddsr.mjs';
import { MESSAGE_LIMITS, Messages, ORPHAN_DAYS } from '../server/messages.mjs';
import { byDay, ofTab, stateOf } from '../src/inbox';
import { orderedMessages, sinceOf, type Message } from '../src/messages';
import { parseEvents } from '../src/notifications';

const DAY = 24 * 3600 * 1000;
const jwt = (claims: Record<string, unknown>) => `Bearer x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const anna = { sub: 'u-1', name: 'anna' };
const flow = { owner: 'flow', sender: 'app-flow' };
const window = { key: 'window/kitchen', title: 'Fenster offen' };

function store(start = 1000) {
  const clock = { now: start };
  return { clock, messages: new Messages({ now: () => clock.now }) };
}

describe('a persistent message', () => {
  it('holds until its sender clears it, however long that takes', () => {
    const { clock, messages } = store();
    expect(messages.raise(window, flow)).toBe('active');
    clock.now += 400 * DAY;
    expect(messages.list(anna)).toEqual([expect.objectContaining({ title: 'Fenster offen', urgency: 'normal', sender: 'app-flow', created: 1000, persistent: true, acknowledgeable: true })]);
    expect(messages.clear('window/kitchen', flow)).toBe(true);
    expect(messages.clear('window/kitchen', flow)).toBe(false);
    expect(messages.list(anna)).toEqual([]);
  });

  it('is changed in place when it is raised again', () => {
    const { clock, messages } = store();
    messages.raise({ ...window, message: 'alt' }, flow);
    const [{ id }] = messages.list(anna);
    clock.now = 5000;
    messages.raise({ ...window, title: 'Fenster noch offen', urgency: 'high' }, flow);
    const list = messages.list(anna);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, title: 'Fenster noch offen', urgency: 'high', created: 1000 });
    expect(list[0].message).toBeUndefined();
  });

  it('goes for everybody when one acknowledges it, and comes back only after it was cleared', () => {
    const { messages } = store();
    messages.raise(window, flow);
    const [{ id }] = messages.list(anna);
    expect(messages.acknowledge(id, anna)).toBe('done');
    expect(messages.acknowledge(id, { sub: 'u-2' })).toBe('done');
    expect(messages.list({ sub: 'u-2' })).toEqual([]);
    expect(messages.raise({ ...window, urgency: 'critical' }, flow)).toBe('acknowledged');
    expect(messages.list(anna)).toEqual([]);
    messages.clear(window.key, flow);
    expect(messages.raise(window, flow)).toBe('active');
    expect(messages.list(anna)[0].id).not.toBe(id);
    expect(messages.acknowledge(id, anna)).toBe('unknown');
  });

  it('that is not acknowledgeable goes by its sender only, unless that fell silent', () => {
    const { clock, messages } = store();
    messages.raise({ ...window, acknowledgeable: 'false' }, flow);
    const [n] = messages.list(anna);
    expect(n.acknowledgeable).toBe(false);
    expect(messages.acknowledge(n.id, anna)).toBe('refused');
    clock.now += (ORPHAN_DAYS - 1) * DAY;
    messages.raise({ ...window, acknowledgeable: 'false' }, flow);
    clock.now += (ORPHAN_DAYS - 1) * DAY;
    expect(messages.acknowledge(n.id, anna)).toBe('refused');
    clock.now += DAY;
    expect(messages.list(anna)[0].acknowledgeable).toBe(true);
    expect(messages.acknowledge(n.id, anna)).toBe('done');
  });

  it("is its sender's: the same key of another is another message", () => {
    const { messages } = store();
    messages.raise(window, flow);
    messages.raise({ ...window, title: 'andere' }, { owner: 'other' });
    expect(messages.list(anna)).toHaveLength(2);
    expect(messages.clear(window.key, { owner: 'third' })).toBe(false);
    messages.clear(window.key, { owner: 'other' });
    expect(messages.list(anna).map((n: Message) => n.title)).toEqual(['Fenster offen']);
    expect(messages.list(anna)[0]).not.toHaveProperty('owner');
  });

  it('for one user is seen and acknowledged by that one only', () => {
    const { messages } = store();
    messages.raise({ ...window, user: 'anna' }, flow);
    const [n] = messages.list(anna);
    expect(n).not.toHaveProperty('user');
    expect(messages.list({ sub: 'u-2', name: 'bert' })).toEqual([]);
    expect(messages.acknowledge(n.id, { sub: 'u-2', name: 'bert' })).toBe('unknown');
    expect(messages.acknowledge(n.id, anna)).toBe('done');
  });

  it('tells its sender, and nobody else, that it was acknowledged', () => {
    const { messages } = store();
    const heard: string[] = [];
    const stop = messages.listenAcknowledged('flow', (key: string) => heard.push(key));
    messages.listenAcknowledged('other', (key: string) => heard.push(`other: ${key}`));
    const acknowledge = () => messages.acknowledge(messages.list(anna)[0].id, anna);
    messages.raise(window, flow);
    acknowledge();
    expect(heard).toEqual(['window/kitchen']);
    messages.clear(window.key, flow);
    expect(heard).toHaveLength(1);
    stop();
    messages.raise(window, flow);
    acknowledge();
    expect(heard).toHaveLength(1);
  });

  it('has the buttons its sender named; each acknowledges, and the sender asks which', () => {
    const { messages } = store();
    messages.raise({ ...window, actions: ' Fenster geschlossen | Ignorieren ' }, flow);
    const [n] = messages.list(anna);
    expect(n.actions).toEqual(['Fenster geschlossen', 'Ignorieren']);
    expect(messages.answer('window/kitchen', flow)).toBe('');
    expect(messages.acknowledge(n.id, anna, 'Später')).toBe('no such action');
    expect(messages.list(anna)).toHaveLength(1);
    expect(messages.acknowledge(n.id, anna, 'Ignorieren')).toBe('done');
    expect(messages.answer('window/kitchen', flow)).toBe('Ignorieren');
    expect(messages.answer('window/kitchen', { owner: 'someone else' })).toBe('');
    expect(messages.history(anna)[0]).toMatchObject({ acknowledgedWith: 'Ignorieren', acknowledgedBy: 'anna' });
    // cleared since: the answer stays until the next one is raised
    messages.clear('window/kitchen', flow);
    expect(messages.answer('window/kitchen', flow)).toBe('Ignorieren');
    messages.raise(window, flow);
    expect(messages.answer('window/kitchen', flow)).toBe('');
  });

  it('has one button Bestätigen without actions, and acknowledges with the first without a choice', () => {
    const { messages } = store();
    messages.raise(window, flow);
    const [n] = messages.list(anna);
    expect(n.actions).toEqual(['Bestätigen']);
    expect(messages.acknowledge(n.id, anna)).toBe('done');
    expect(messages.answer('window/kitchen', flow)).toBe('Bestätigen');
  });

  it('refuses buttons that are too many or named twice', () => {
    const { messages } = store();
    expect(() => messages.raise({ ...window, actions: 'a|b|c|d|e' }, flow)).toThrow('at most 4 actions');
    expect(() => messages.raise({ ...window, actions: 'a|a' }, flow)).toThrow('once');
    messages.raise({ ...window, actions: '|' }, flow);
    expect(messages.list(anna)[0].actions).toEqual(['Bestätigen']);
  });

  it('refuses what a sender got wrong', () => {
    const { messages } = store();
    expect(() => messages.raise({ title: 't' }, flow)).toThrow('key is required');
    expect(() => messages.raise({ key: 'k' }, flow)).toThrow('title is required');
    expect(() => messages.raise({ key: 'x'.repeat(201), title: 't' }, flow)).toThrow('key');
    expect(() => messages.raise({ key: 'k', title: 't', urgency: 'loud' }, flow)).toThrow('urgency');
    expect(() => messages.raise({ key: 'k', title: 't', acknowledgeable: 'maybe' }, flow)).toThrow('acknowledgeable');
    expect(() => messages.clear('', flow)).toThrow('key is required');
    for (let i = 0; i < MESSAGE_LIMITS.perSender; i++) messages.raise({ key: `k${i}`, title: 't' }, flow);
    expect(() => messages.raise({ key: 'more', title: 't' }, flow)).toThrow('at most');
    expect(messages.raise({ key: 'k0', title: 'changed' }, flow)).toBe('active');
    expect(messages.raise({ key: 'more', title: 't' }, { owner: 'other' })).toBe('active');
  });

  it('stays in the history with who acknowledged it and when it was over, for 30 days', () => {
    const { clock, messages } = store();
    messages.raise(window, flow);
    clock.now = 2000;
    messages.acknowledge(messages.list(anna)[0].id, anna);
    clock.now = 3000;
    messages.clear(window.key, flow);
    expect(messages.history(anna)).toEqual([expect.objectContaining({ created: 1000, acknowledged: 2000, acknowledgedBy: 'anna', cleared: 3000 })]);
    clock.now += 31 * DAY;
    expect(messages.history(anna)).toEqual([]);
  });

  it('outlives a restart in the volume', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'messages-'));
    const file = join(dir, 'messages.json');
    const first = new Messages({ file });
    first.raise(window, flow);
    first.raise({ key: 'humidity', title: 'Lüften' }, flow);
    first.acknowledge(first.list(anna)[1].id, anna);
    first.close();
    const second = new Messages({ file });
    expect(second.list(anna).map((n: Message) => n.title)).toEqual(['Fenster offen']);
    expect(second.raise({ key: 'humidity', title: 'Lüften' }, flow)).toBe('acknowledged');
    expect(second.clear(window.key, flow)).toBe(true);
    second.close();
    await rm(dir, { recursive: true, force: true });
  });
});

describe('the server', () => {
  type Launcher = Server & { notify: Server & { closeAllConnections(): void }; closeAllConnections(): void };
  let server: Launcher;
  let page: string;
  let service: string;
  let data: string;
  const sender = jwt({ sub: 's-flow', preferred_username: 'service-account-app-flow' });
  const user = jwt({ sub: 'u-1', preferred_username: 'anna' });

  beforeAll(async () => {
    data = await mkdtemp(join(tmpdir(), 'launcher-'));
    process.env.LAUNCHER_DATA = data;
    process.env.LAUNCHER_HTML = join(__dirname, '../../html');
    const { start } = await import('../server/server.mjs');
    server = (await start(0)) as unknown as Launcher;
    page = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    service = `http://127.0.0.1:${(server.notify.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    server.notify.closeAllConnections();
    await new Promise((ok) => server.close(ok));
    await rm(data, { recursive: true, force: true });
  });

  const operation = (name: string, query: Record<string, string>, authorization = sender) =>
    fetch(`${service}/${name}?${new URLSearchParams(query)}`, { method: 'POST', headers: { authorization } });
  const asUser = (path: string, init: RequestInit = {}, authorization = user) => fetch(page + path, { ...init, headers: { authorization } });

  /** The events of a stream, one by one */
  async function open(url: string, authorization: string) {
    const ctl = new AbortController();
    const r = await fetch(url, { headers: { authorization }, signal: ctl.signal });
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const queue: Array<{ event: string; data: string }> = [];
    return {
      type: r.headers.get('content-type'),
      close: () => ctl.abort(),
      next: async () => {
        while (!queue.length) {
          const { events, rest } = parseEvents(buffer + (await reader.read()).value);
          buffer = rest;
          queue.push(...events);
        }
        return queue.shift()!;
      },
    };
  }

  it('takes a message in, streams it to the page, and tells the sender when a user acknowledges it', async () => {
    const pages = await open(`${page}/api/notifications/stream`, user);
    expect((await pages.next()).event).toBe('snapshot');
    expect(await pages.next()).toEqual({ event: 'messages', data: '[]' });
    const acknowledged = await open(`${service}/acknowledged`, sender);
    expect(acknowledged.type).toContain('text/event-stream');

    const raised = await operation('raise', { key: 'a&b', title: 'Lüften' });
    expect([raised.status, await raised.text()]).toEqual([200, 'active']);
    const [n] = JSON.parse((await pages.next()).data) as Message[];
    expect(n).toMatchObject({ title: 'Lüften', sender: 'app-flow', acknowledgeable: true });

    expect((await asUser(`/api/messages/acknowledge?id=${n.id}`, { method: 'POST' })).status).toBe(204);
    expect(await pages.next()).toEqual({ event: 'messages', data: '[]' });
    const told = await acknowledged.next();
    expect(told.event).toBe('value');
    expect(JSON.parse(told.data).data).toContain('name="result" value="a&amp;b"');

    expect(await (await operation('raise', { key: 'a&b', title: 'Lüften' })).text()).toBe('acknowledged');
    expect(await (await operation('clear', { key: 'a&b' })).text()).toBe('true');
    const [last] = await (await asUser('/api/notifications/history')).json();
    expect(last).toMatchObject({ id: n.id, persistent: true, acknowledgedBy: 'anna', cleared: expect.any(Number) });
    pages.close();
    acknowledged.close();
  });

  it('acknowledges with the button a user chose, and tells the sender which on answer', async () => {
    await operation('raise', { key: 'door', title: 'Tür offen', actions: 'Zu|Egal' });
    const n = ((await (await asUser('/api/messages')).json()) as Message[]).find((m) => m.title === 'Tür offen')!;
    expect(n.actions).toEqual(['Zu', 'Egal']);
    expect(await (await operation('answer', { key: 'door' })).text()).toBe('');
    expect((await asUser(`/api/messages/acknowledge?id=${n.id}&action=Nein`, { method: 'POST' })).status).toBe(400);
    expect((await asUser(`/api/messages/acknowledge?id=${n.id}&action=Egal`, { method: 'POST' })).status).toBe(204);
    expect(await (await operation('answer', { key: 'door' })).text()).toBe('Egal');
    expect(await (await operation('clear', { key: 'door' })).text()).toBe('true');
  });

  it('answers what is wrong, and nothing without a token', async () => {
    expect((await operation('raise', { title: 'ohne Schlüssel' })).status).toBe(400);
    expect((await fetch(`${service}/raise?key=k&title=t`)).status).toBe(405);
    expect((await fetch(`${service}/acknowledged`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${page}/api/messages`)).status).toBe(401);
    expect((await fetch(`${page}/api/messages/acknowledge?id=x`, { method: 'POST' })).status).toBe(401);
    expect((await asUser('/api/messages/acknowledge?id=x')).status).toBe(405);
    expect((await asUser('/api/messages/acknowledge?id=x', { method: 'POST' })).status).toBe(404);
    await operation('raise', { key: 'fixed', title: 'Alarm', acknowledgeable: 'false' });
    const [n] = await (await asUser('/api/messages')).json();
    expect((await asUser(`/api/messages/acknowledge?id=${n.id}`, { method: 'POST' })).status).toBe(409);
    expect(await (await operation('clear', { key: 'fixed' }, jwt({ sub: 'other' }))).text()).toBe('false');
    expect(await (await operation('clear', { key: 'fixed' })).text()).toBe('true');
  });
});

describe('the contract', () => {
  const options = { provider: 'app-launcher', host: 'http://p', basePath: '/n', issuer: 'http://i' };

  it('is one of its own beside the notifications, which stay as they are', () => {
    expect(contractXmi(MESSAGES)).toContain('name="LauncherMessages" version="1.1.0"');
    expect(contractXmi()).toBe(contractXmi(NOTIFICATIONS));
    const doc = providerXmi({ ...options, contract: MESSAGES });
    expect(doc).toContain('implementationId="node:app-launcher-messages:0"');
    expect(doc.match(/binding="QUERY"/g)).toHaveLength(9);
    expect(doc).toContain('name="acknowledged" method="GET" path="/acknowledged" operation="/1/@operations.2"');
    expect(doc).toContain(MESSAGES.body);
  });

  it('names the parameters of each operation it binds', () => {
    for (const contract of [NOTIFICATIONS, MESSAGES]) {
      const parameters = contract.body.split('<operations ').slice(1).map((o) => (o.match(/<parameters /g) ?? []).length);
      expect(contract.operations.map((o) => o.parameters)).toEqual(parameters);
    }
  });

  it('sends a value as emf.services does, and takes the owner from the token', () => {
    const event = valueEvent('a"b');
    expect(event).toMatch(/^event: value\ndata: \{.*\}\n\n$/);
    expect(JSON.parse(event.slice(event.indexOf('{')))).toMatchObject({ specversion: '1.0', datacontenttype: 'application/xml' });
    expect(ownerOf(jwt({ sub: 'x' }))).toBe('x');
    expect(ownerOf(undefined)).toBe('');
  });
});

describe('the page', () => {
  const message = (o: Partial<Message>): Message => ({ id: 'm', title: 't', urgency: 'normal', created: 0, persistent: true, acknowledgeable: true, actions: ['Bestätigen'], ...o });

  it('shows urgent ones first, then the one that holds the longest', () => {
    const list = [message({ id: 'new', created: 2 }), message({ id: 'old', created: 1 }), message({ id: 'urgent', created: 3, urgency: 'critical' })];
    expect(orderedMessages(list).map((n) => n.id)).toEqual(['urgent', 'old', 'new']);
  });

  it('says since when, with the date when that was not today', () => {
    const now = new Date(2026, 11, 30, 18, 0).getTime();
    expect(sinceOf(new Date(2026, 11, 30, 14, 5).getTime(), now)).toBe('seit 14:05');
    expect(sinceOf(new Date(2026, 11, 28, 14, 5).getTime(), now)).toMatch(/^seit 28\.12\.,? 14:05$/);
  });

  it('lists them among the notifications by their state', () => {
    expect(stateOf(message({}))).toBe('open');
    expect(stateOf(message({ acknowledged: 1 }))).toBe('acknowledged');
    expect(stateOf(message({ acknowledged: 1, cleared: 2 }))).toBe('over');
    expect(byDay([message({ id: 'a', created: 1 }), message({ id: 'b', created: 2 })], 3)[0].items.map((n) => n.id)).toEqual(['b', 'a']);
  });
});

describe('the tabs of the page of notifications', () => {
  const message = (o: Partial<Message>): Message => ({ id: 'm', title: 't', urgency: 'normal', created: 0, persistent: true, acknowledgeable: true, actions: ['Bestätigen'], ...o });
  const note = { id: 'n', title: 'n', urgency: 'normal' as const, created: 5, expires: 10, duration: 5 };

  it('keep the notifications apart from the messages, the open ones urgent first, then the oldest', () => {
    const list = [note, message({ id: 'old', created: 1 }), message({ id: 'done', created: 3, acknowledged: 4 }), message({ id: 'new', created: 2 })];
    expect(ofTab(list, 'notifications', 0).open.map((n) => n.id)).toEqual(['n']);
    const open = ofTab(list, 'open', 0);
    expect(open.open.map((n) => n.id)).toEqual(['old', 'new']);
    expect(ofTab([message({ id: 'calm', created: 1 }), message({ id: 'fire', created: 2, urgency: 'critical' })], 'open', 0).open.map((n) => n.id)).toEqual(['fire', 'calm']);
    expect(open.done.map((n) => n.id)).toEqual(['done']);
  });
});
