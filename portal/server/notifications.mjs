// The launcher's notifications: what senders hand in through the DDSR service (ddsr.mjs, port
// LAUNCHER_NOTIFY_PORT), kept in memory until they run out, and streamed to the pages of the
// signed-in users (Server-Sent Events below the route `app`).
//
//   urgency    low | normal | high | critical   how the page shows it (colour, sound of the screen reader)
//   duration   seconds on screen; 0 = until the user closes it; none = by urgency (DEFAULT_SECONDS)
//   user       optional: only for this user (the subject or the user name of their token); none = everybody
//
// The history (the page left of the start page lists it) keeps the last HISTORY.days days, at most
// HISTORY.size, with when each was taken back; in the volume (notifications.json), so it outlives a
// restart, and with it the ones still open.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const URGENCIES = ['low', 'normal', 'high', 'critical'];
/** Seconds on screen when the sender names none */
export const DEFAULT_SECONDS = { low: 6, normal: 10, high: 30, critical: 0 };
/** The longest a notification may ask for, and how long one "until closed" is kept for new pages */
export const MAX_SECONDS = 24 * 3600;
export const LIMITS = { title: 120, message: 1000, user: 200, sender: 120, open: 100 };
export const HISTORY = { days: 30, size: 300 };

/** The fault of a sender: the DDSR dispatcher answers it with 400 and the text */
export class Refused extends Error {
  status = 400;
}

/** Plain text, one paragraph at most, no control characters; cut to the limit */
export function text(value, limit) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim()
    .slice(0, limit);
}

/** The urgency a sender named, `normal` without one */
export function urgencyOf(value) {
  const urgency = value === undefined || value === null || value === '' ? 'normal' : String(value).toLowerCase();
  if (!URGENCIES.includes(urgency)) throw new Refused(`urgency must be one of ${URGENCIES.join(', ')}`);
  return urgency;
}

/**
 * Checks what a sender handed in and makes a notification of it.
 * @param {{title?: unknown, message?: unknown, urgency?: unknown, duration?: unknown, user?: unknown}} input
 * @param {{sender?: string, now?: number, id?: string}} [context]
 */
export function makeNotification(input, { sender, now = Date.now(), id = randomUUID() } = {}) {
  const title = text(input.title, LIMITS.title);
  if (!title) throw new Refused('title is required');
  const message = text(input.message, LIMITS.message);
  const urgency = urgencyOf(input.urgency);
  let seconds = DEFAULT_SECONDS[urgency];
  if (input.duration !== undefined && input.duration !== null && input.duration !== '') {
    seconds = Number(input.duration);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > MAX_SECONDS) throw new Refused(`duration must be whole seconds from 0 to ${MAX_SECONDS}`);
  }
  const user = text(input.user, LIMITS.user);
  /** @type {{id: string, title: string, message?: string, urgency: string, duration: number, created: number, expires: number, user?: string, sender?: string, dismissed?: number}} */
  const n = { id, title, urgency, duration: seconds, created: now, expires: now + (seconds || MAX_SECONDS) * 1000 };
  if (message) n.message = message;
  if (user) n.user = user;
  if (sender) n.sender = text(sender, LIMITS.sender);
  return n;
}

/** Whether a page of this user sees the notification */
export function isFor(n, who) {
  if (!n.user) return true;
  return !!who && (n.user === who.sub || (!!who.name && n.user.toLowerCase() === who.name.toLowerCase()));
}

/** What the page gets: without the recipient, which says nothing to the one it is for */
function shown(n) {
  const { user: _user, ...rest } = n;
  return rest;
}

/** The open notifications, the history and the pages listening */
export class Notifications {
  /** @type {Map<string, any>} */
  #open = new Map();
  /** @type {any[]} oldest first */
  #history = [];
  /** @type {Set<{who: any, send: (event: string, data: unknown) => void}>} */
  #listeners = new Set();
  #timers = new Map();
  #now;
  #file;
  #saving;

  /** @param {{now?: () => number, file?: string}} [options] file: where the history is kept */
  constructor({ now = () => Date.now(), file } = {}) {
    this.#now = now;
    this.#file = file;
    if (file) this.#load();
  }

  /** A new notification; the oldest goes when too many are open. Returns its id. */
  add(input, context = {}) {
    const n = makeNotification(input, { ...context, now: this.#now() });
    if (this.#open.size >= LIMITS.open) this.dismiss(this.#open.keys().next().value);
    this.#history.push(n);
    this.#prune();
    this.#keep(n);
    for (const l of this.#listeners) if (isFor(n, l.who)) l.send('notification', shown(n));
    this.#save();
    return n.id;
  }

  /** Open until it runs out */
  #keep(n) {
    this.#open.set(n.id, n);
    const timer = setTimeout(() => this.dismiss(n.id, false), Math.max(0, n.expires - this.#now()));
    timer.unref?.();
    this.#timers.set(n.id, timer);
  }

  /**
   * Takes a notification away; the pages hide it. Expiry is not announced (the page counts the
   * time itself), a dismissal is, and the history remembers when.
   * @returns whether there was one
   */
  dismiss(id, announce = true) {
    const n = this.#open.get(id);
    if (!n) return false;
    this.#open.delete(id);
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    if (announce) {
      n.dismissed = this.#now();
      for (const l of this.#listeners) if (isFor(n, l.who)) l.send('dismiss', { id, dismissed: n.dismissed });
      this.#save();
    }
    return true;
  }

  /** What a page of this user shows right now */
  list(who) {
    const now = this.#now();
    return [...this.#open.values()].filter((n) => n.expires > now && isFor(n, who)).map(shown);
  }

  /** All of this user's notifications of the last days, newest first */
  history(who) {
    this.#prune();
    return this.#history.filter((n) => isFor(n, who)).reverse().map(shown);
  }

  /** A page listens; returns how it stops */
  listen(who, send) {
    const listener = { who, send };
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get listening() {
    return this.#listeners.size;
  }

  close() {
    this.#timers.forEach(clearTimeout);
    this.#timers.clear();
    this.#listeners.clear();
    if (this.#saving) {
      clearTimeout(this.#saving);
      this.#write();
    }
  }

  #prune() {
    const since = this.#now() - HISTORY.days * 24 * 3600 * 1000;
    const keep = this.#history.filter((n) => n.created >= since || this.#open.has(n.id));
    this.#history = keep.slice(Math.max(0, keep.length - HISTORY.size));
  }

  #load() {
    try {
      const list = JSON.parse(readFileSync(this.#file, 'utf-8'));
      if (!Array.isArray(list)) return;
      const now = this.#now();
      this.#history = list.filter((n) => n && typeof n.id === 'string' && typeof n.title === 'string' && typeof n.created === 'number');
      this.#prune();
      for (const n of this.#history) if (!n.dismissed && n.expires > now) this.#keep(n);
    } catch {
      /* none yet, or unreadable: a fresh history */
    }
  }

  /** Written a moment later, several changes at once; beside and renamed, never half a file */
  #save() {
    if (!this.#file || this.#saving) return;
    this.#saving = setTimeout(() => this.#write(), 500);
    this.#saving.unref?.();
  }

  #write() {
    this.#saving = undefined;
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      const temp = `${this.#file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(this.#history) + '\n');
      renameSync(temp, this.#file);
    } catch (e) {
      console.error(`notifications: ${e.message}`);
    }
  }
}

/**
 * Streams the notifications of one user as Server-Sent Events: first `snapshot` (the open ones),
 * then `notification` and `dismiss`, with `messages` the persistent messages (messages.mjs), all of
 * them at the start and with every change, and a comment every 25 s so no proxy closes the line.
 */
export function stream(request, response, notifications, who, messages) {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
    connection: 'keep-alive',
  });
  const send = (event, data) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  response.write('retry: 5000\n\n');
  send('snapshot', notifications.list(who));
  if (messages) send('messages', messages.list(who));
  const stops = [notifications.listen(who, send)];
  if (messages) stops.push(messages.listen(who, send));
  const beat = setInterval(() => response.write(': beat\n\n'), 25_000);
  const end = () => {
    clearInterval(beat);
    stops.forEach((stop) => stop());
  };
  request.on('close', end);
  response.on('error', end);
}
