// The launcher's persistent messages: what holds for as long as a condition does ("Fenster offen",
// "Bitte lüften"), beside the notifications (notifications.mjs), which report what happened and run
// out. Senders hand them in through the DDSR service LauncherMessages (ddsr.mjs):
//
//   raise         the condition holds. The key names it, chosen by the sender and unique among the
//                 sender's own; raising it again changes the message in place, never adds a second
//   clear         the condition is over: the message goes away on every page
//   acknowledged  the keys of the sender's messages as users acknowledge them
//   answer        which button a user acknowledged the sender's message with
//
// A user acknowledges a message on the page, for everybody who sees it, with one of the buttons its
// sender named (`actions`, "Fenster geschlossen|Ignorieren"; without: one button "Bestätigen").
// Every button acknowledges; which one, the sender asks with `answer`. It stays away until the
// sender cleared it and raises it anew. A message the sender made not acknowledgeable has no
// button, except when its sender has been silent for ORPHAN_DAYS: it may be gone for good.
//
// Kept in the volume (messages.json), so they outlive a restart; those that are over are the
// history, for as long as the one of the notifications.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { HISTORY, isFor, LIMITS, Refused, text, urgencyOf } from './notifications.mjs';

/** The longest key, and how many messages of one sender hold at a time */
export const MESSAGE_LIMITS = { key: 200, perSender: 50, actions: 4, action: 30 };
/** The button of a message whose sender named none */
export const DEFAULT_ACTION = 'Bestätigen';
/** Without a word of its sender for so long, any message can be acknowledged */
export const ORPHAN_DAYS = 7;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** A boolean as it comes in a query; the fallback without one */
function flag(name, value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const s = String(value).toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  throw new Refused(`${name} must be true or false`);
}

/** The buttons a sender named, "A|B|C"; undefined for the one default button */
export function actionsOf(value) {
  if (value === undefined || value === null || String(value).trim() === '') return undefined;
  const list = String(value)
    .split('|')
    .map((a) => text(a, MESSAGE_LIMITS.action))
    .filter(Boolean);
  if (!list.length) return undefined;
  if (list.length > MESSAGE_LIMITS.actions) throw new Refused(`at most ${MESSAGE_LIMITS.actions} actions`);
  if (new Set(list).size !== list.length) throw new Refused('every action must be named once');
  return list;
}

function keyOf(value) {
  const key = String(value ?? '').trim();
  if (!key) throw new Refused('key is required');
  // not cut as a text is: two long keys must not become one
  if (key.length > MESSAGE_LIMITS.key || /[\u0000-\u001f\u007f]/.test(key)) throw new Refused(`key must be at most ${MESSAGE_LIMITS.key} characters, without control characters`);
  return key;
}

export class Messages {
  /** @type {any[]} oldest first; one without `cleared` holds */
  #all = [];
  /** @type {Set<{who: any, send: (event: string, data: unknown) => void}>} the pages */
  #pages = new Set();
  /** @type {Set<{owner: string, send: (key: string) => void}>} the senders that hear of acknowledgements */
  #senders = new Set();
  #now;
  #file;
  #saving;

  /** @param {{now?: () => number, file?: string}} [options] */
  constructor({ now = () => Date.now(), file } = {}) {
    this.#now = now;
    this.#file = file;
    if (file) this.#load();
  }

  /**
   * The condition holds.
   * @param {{key?: unknown, title?: unknown, message?: unknown, urgency?: unknown, user?: unknown, acknowledgeable?: unknown, actions?: unknown}} input
   * @param {{owner?: string, sender?: string}} [context] owner: whose keys these are (the token's subject); sender: the name shown
   * @returns {'active' | 'acknowledged'} whether the pages show it, or a user acknowledged it already
   */
  raise(input, { owner = '', sender } = {}) {
    const key = keyOf(input.key);
    const title = text(input.title, LIMITS.title);
    if (!title) throw new Refused('title is required');
    const wanted = {
      title,
      message: text(input.message, LIMITS.message) || undefined,
      urgency: urgencyOf(input.urgency),
      user: text(input.user, LIMITS.user) || undefined,
      acknowledgeable: flag('acknowledgeable', input.acknowledgeable, true),
      actions: actionsOf(input.actions),
      sender: sender ? text(sender, LIMITS.sender) : undefined,
    };
    const now = this.#now();
    this.#prune();
    const n = this.#find(owner, key);
    if (!n) {
      if (this.#all.filter((m) => !m.cleared && m.owner === owner).length >= MESSAGE_LIMITS.perSender)
        throw new Refused(`at most ${MESSAGE_LIMITS.perSender} messages of one sender at a time`);
      this.#all.push({ id: randomUUID(), key, owner, created: now, updated: now, ...wanted });
      this.#changed();
      return 'active';
    }
    const changed = Object.entries(wanted).some(([k, v]) => JSON.stringify(n[k]) !== JSON.stringify(v));
    // a sender may raise it with every value of a sensor: that alone is written once an hour
    if (changed || now - n.updated >= HOUR) {
      Object.assign(n, wanted, { updated: now });
      if (changed) this.#changed();
      else this.#save();
    }
    return n.acknowledged ? 'acknowledged' : 'active';
  }

  /** The condition is over. Returns whether it held. */
  clear(key, { owner = '' } = {}) {
    const n = this.#find(owner, keyOf(key));
    if (!n) return false;
    n.cleared = this.#now();
    this.#changed();
    return true;
  }

  /**
   * A user acknowledges a message, for everybody, with one of its buttons.
   * @param {string | null} [action] the button; none = the first
   * @returns {'done' | 'unknown' | 'refused' | 'no such action'} done also when somebody else was faster
   */
  acknowledge(id, who, action) {
    const n = this.#all.find((m) => m.id === id && !m.cleared && isFor(m, who));
    if (!n) return 'unknown';
    if (n.acknowledged) return 'done';
    if (!this.#acknowledgeable(n)) return 'refused';
    const buttons = n.actions ?? [DEFAULT_ACTION];
    const chosen = action ? String(action) : buttons[0];
    if (!buttons.includes(chosen)) return 'no such action';
    n.acknowledged = this.#now();
    n.acknowledgedWith = chosen;
    if (who?.name) n.acknowledgedBy = who.name;
    this.#changed();
    for (const s of this.#senders) if (s.owner === n.owner) s.send(n.key);
    return 'done';
  }

  /**
   * Which button a user acknowledged the caller's message with: the latest message of this key,
   * also when it was cleared since; empty while none was acknowledged.
   */
  answer(key, { owner = '' } = {}) {
    const k = keyOf(key);
    const n = this.#all.findLast((m) => m.owner === owner && m.key === k);
    return n?.acknowledgedWith ?? '';
  }

  /** What a page of this user shows right now, oldest first */
  list(who) {
    return this.#all.filter((n) => !n.cleared && !n.acknowledged && isFor(n, who)).map((n) => this.#shown(n));
  }

  /** All of this user's messages of the last days, also those that are over, newest first */
  history(who) {
    this.#prune();
    return this.#all.filter((n) => isFor(n, who)).reverse().map((n) => this.#shown(n));
  }

  /** A page hears the whole list with every change; returns how it stops */
  listen(who, send) {
    const page = { who, send };
    this.#pages.add(page);
    return () => this.#pages.delete(page);
  }

  /** A sender hears the keys of its own messages that are acknowledged from now on; returns how it stops */
  listenAcknowledged(owner, send) {
    const s = { owner, send };
    this.#senders.add(s);
    return () => this.#senders.delete(s);
  }

  close() {
    this.#pages.clear();
    this.#senders.clear();
    if (this.#saving) {
      clearTimeout(this.#saving);
      this.#write();
    }
  }

  #find(owner, key) {
    return this.#all.find((n) => !n.cleared && n.owner === owner && n.key === key);
  }

  #acknowledgeable(n) {
    return n.acknowledgeable || this.#now() - n.updated >= ORPHAN_DAYS * DAY;
  }

  /** What the page gets: without whom it is for and whose key it is */
  #shown(n) {
    const { user: _user, owner: _owner, key: _key, updated: _updated, ...rest } = n;
    return { ...rest, persistent: true, acknowledgeable: this.#acknowledgeable(n), actions: n.actions ?? [DEFAULT_ACTION] };
  }

  #changed() {
    for (const p of this.#pages) p.send('messages', this.list(p.who));
    this.#save();
  }

  /** What is over goes with time, and so does what was acknowledged and never cleared */
  #prune() {
    const since = this.#now() - HISTORY.days * DAY;
    const keep = this.#all.filter((n) => (n.cleared ?? (n.acknowledged && Math.max(n.acknowledged, n.updated)) ?? Infinity) >= since);
    let over = keep.filter((n) => n.cleared).length - HISTORY.size;
    this.#all = keep.filter((n) => !(n.cleared && over-- > 0));
  }

  #load() {
    try {
      const list = JSON.parse(readFileSync(this.#file, 'utf-8'));
      if (!Array.isArray(list)) return;
      this.#all = list.filter((n) => n && [n.id, n.key, n.owner, n.title].every((v) => typeof v === 'string') && [n.created, n.updated].every((v) => typeof v === 'number'));
      this.#prune();
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(`messages: ${e.message}`);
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
      writeFileSync(temp, JSON.stringify(this.#all) + '\n');
      renameSync(temp, this.#file);
    } catch (e) {
      console.error(`messages: ${e.message}`);
    }
  }
}
