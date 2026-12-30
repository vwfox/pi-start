/**
 * The notifications on the launcher: what senders hand in through the DDSR service
 * `LauncherNotifications` (portal/server/ddsr.mjs) comes from the launcher's server as
 * Server-Sent Events, read with fetch (an EventSource cannot send the session's token).
 *
 * - Top right, newest first, at most MAX_SHOWN at a time; the rest wait and move up.
 * - The urgency decides the colour and how a screen reader hears it: `critical` as an alert,
 *   the others as a status.
 * - The duration counts down as a bar; it stops while the pointer or the focus is on the
 *   notification. Duration 0: it stays until the user closes it.
 * - Closing is the user's own: this browser remembers it, so the page does not show it again.
 */

export type Urgency = 'low' | 'normal' | 'high' | 'critical';

export interface Notification {
  id: string;
  title: string;
  message?: string;
  urgency: Urgency;
  /** Seconds on screen; 0 = until closed */
  duration: number;
  created: number;
  expires: number;
  sender?: string;
  /** When the sender took it back */
  dismissed?: number;
}

/** How the launcher reaches its server: the route, with the session's token */
export type Call = (path: string, init?: RequestInit) => Promise<Response>;

export const STREAM = '/api/notifications/stream';
export const MAX_SHOWN = 4;
const CLOSED = 'portal.launcher.closed';
export const LABEL: Record<Urgency, string> = { low: 'Hinweis', normal: 'Mitteilung', high: 'Wichtig', critical: 'Dringend' };
export const ICON: Record<Urgency, string> = {
  low: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  normal: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  high: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  critical: '<path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9z"/><path d="M12 8v4M12 16h.01"/>',
};

/** One event of a Server-Sent Events stream */
export interface StreamEvent {
  event: string;
  data: string;
}

/** Splits what came so far into events; returns them and the unfinished rest */
export function parseEvents(buffer: string): { events: StreamEvent[]; rest: string } {
  const events: StreamEvent[] = [];
  const blocks = buffer.replace(/\r\n?/g, '\n').split('\n\n');
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

/** How long it still stays, in ms; Infinity until closed; 0 if it ran out */
export function remaining(n: Notification, now = Date.now()): number {
  if (!n.duration) return Infinity;
  return Math.max(0, Math.min(n.duration * 1000, n.expires - now));
}

/** The order on screen: urgent ones first, then the newest */
export function ordered(list: Notification[]): Notification[] {
  const rank: Record<Urgency, number> = { critical: 0, high: 1, normal: 2, low: 3 };
  return [...list].sort((a, b) => rank[a.urgency] - rank[b.urgency] || b.created - a.created);
}

const CSS = `
.notes{position:absolute;top:64px;right:18px;z-index:40;display:flex;flex-direction:column;gap:10px;width:min(380px,calc(100% - 36px));pointer-events:none}
.notes[hidden]{display:none}
.notice{pointer-events:auto;position:relative;overflow:hidden;display:grid;grid-template-columns:auto 1fr auto;gap:4px 12px;align-items:start;
  padding:13px 14px 15px;border-radius:16px;color:#fff;background:rgba(18,22,30,.62);
  -webkit-backdrop-filter:blur(22px) saturate(1.5);backdrop-filter:blur(22px) saturate(1.5);
  border:1px solid rgba(255,255,255,.16);box-shadow:0 10px 34px rgba(0,0,0,.32);
  animation:note-in .32s cubic-bezier(.2,.9,.3,1.2) both}
.notice.out{animation:note-out .22s ease-in both}
.notice .ic{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:var(--u);grid-row:span 2}
.notice .ic svg{width:18px;height:18px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.notice .hd{display:flex;gap:8px;align-items:baseline;min-width:0}
.notice .t{font-weight:650;font-size:14.5px;line-height:1.3;overflow-wrap:anywhere}
.notice .m{grid-column:2;font-size:13.5px;line-height:1.4;opacity:.88;white-space:pre-line;overflow-wrap:anywhere}
.notice .meta{grid-column:2;font-size:11.5px;opacity:.6}
.notice .x{appearance:none;border:0;background:rgba(255,255,255,.1);color:#fff;width:26px;height:26px;border-radius:8px;cursor:pointer;font-size:13px;line-height:1;grid-row:span 2}
.notice .x:hover,.notice .x:focus-visible{background:rgba(255,255,255,.24);outline:none}
.notice .bar{position:absolute;left:0;bottom:0;height:3px;width:100%;background:var(--u);transform-origin:left;opacity:.9}
.notice.low{--u:linear-gradient(145deg,#94a3b8,#64748b)}
.notice.normal{--u:linear-gradient(145deg,#60a5fa,#2563eb)}
.notice.high{--u:linear-gradient(145deg,#fbbf24,#d97706);border-color:rgba(251,191,36,.45)}
.notice.critical{--u:linear-gradient(145deg,#f87171,#dc2626);border-color:rgba(248,113,113,.7);background:rgba(60,12,16,.7);animation:note-in .32s cubic-bezier(.2,.9,.3,1.2) both,note-pulse 2s ease-in-out .4s infinite}
.notes .more{pointer-events:auto;align-self:flex-end;font-size:12px;padding:4px 10px;border-radius:999px;background:rgba(18,22,30,.55);color:#fff;border:1px solid rgba(255,255,255,.14)}
@keyframes note-in{from{opacity:0;transform:translateX(24px) scale(.97)}}
@keyframes note-out{to{opacity:0;transform:translateX(24px) scale(.97)}}
@keyframes note-pulse{50%{box-shadow:0 10px 34px rgba(0,0,0,.32),0 0 0 4px rgba(248,113,113,.35)}}
@media (max-width:640px){.notes{top:58px;right:12px;width:calc(100% - 24px)}}
@media (prefers-reduced-motion:reduce){.notice,.notice.out,.notice.critical{animation:none}}
`;

interface Shown {
  n: Notification;
  el?: HTMLElement;
  /** ms left when it was last paused or started, and since when it runs */
  left: number;
  since: number;
  timer?: ReturnType<typeof setTimeout>;
  paused: boolean;
}

export class NotificationView {
  private readonly box: HTMLElement;
  private readonly live: HTMLElement;
  private readonly alert: HTMLElement;
  private readonly items = new Map<string, Shown>();
  private readonly closed: Set<string>;
  private abort?: AbortController;
  private retry?: ReturnType<typeof setTimeout>;
  private pause = 2000;
  private alive = true;
  /** Who else wants the events of the stream (the page of all notifications) */
  readonly listeners = new Set<(e: { event: string; data: unknown }) => void>();

  constructor(
    root: ShadowRoot | HTMLElement,
    container: HTMLElement,
    private readonly call: Call,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    root.append(style);
    this.box = document.createElement('section');
    this.box.className = 'notes';
    this.box.setAttribute('aria-label', 'Benachrichtigungen');
    // two live regions: a status for the most, an alert for the critical ones
    this.live = Object.assign(document.createElement('div'), { className: 'sr' });
    this.live.setAttribute('role', 'status');
    this.alert = Object.assign(document.createElement('div'), { className: 'sr' });
    this.alert.setAttribute('role', 'alert');
    for (const r of [this.live, this.alert]) r.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
    container.append(this.box, this.live, this.alert);
    this.closed = this.loadClosed();
    this.box.addEventListener('click', this.onClick);
    for (const [type, on] of [['pointerover', true], ['pointerout', false], ['focusin', true], ['focusout', false]] as const)
      this.box.addEventListener(type, (e) => this.hold(e, on));
    void this.connect();
  }

  /** While the page of all notifications is shown, none pops up here */
  set hidden(hidden: boolean) {
    this.box.hidden = hidden;
  }

  destroy(): void {
    this.alive = false;
    this.listeners.clear();
    this.abort?.abort();
    clearTimeout(this.retry);
    this.items.forEach((s) => clearTimeout(s.timer));
    this.box.remove();
    this.live.remove();
    this.alert.remove();
  }

  /** Reads the stream; on an end or a failure again after a growing pause, as long as the page stands */
  private async connect(): Promise<void> {
    this.abort = new AbortController();
    try {
      const r = await this.call(STREAM, { headers: { accept: 'text/event-stream' }, cache: 'no-store', signal: this.abort.signal });
      // 401/403: no notifications for this user (no permission or no server of this version)
      if (r.status === 401 || r.status === 403 || r.status === 404) return;
      if (!r.ok || !r.body) throw new Error(String(r.status));
      this.pause = 2000;
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const { events, rest } = parseEvents(buffer + value);
        buffer = rest;
        for (const e of events) this.on(e);
      }
    } catch {
      /* again below */
    }
    if (!this.alive) return;
    this.retry = setTimeout(() => void this.connect(), this.pause);
    this.pause = Math.min(this.pause * 2, 60_000);
  }

  private on(e: StreamEvent): void {
    let data: unknown;
    try {
      data = JSON.parse(e.data);
    } catch {
      return;
    }
    this.listeners.forEach((l) => l({ event: e.event, data }));
    if (e.event === 'snapshot' && Array.isArray(data)) {
      const open = new Set((data as Notification[]).map((n) => n.id));
      for (const id of [...this.items.keys()]) if (!open.has(id)) this.remove(id);
      for (const id of [...this.closed]) if (!open.has(id)) this.closed.delete(id);
      this.saveClosed();
      for (const n of data as Notification[]) this.add(n, false);
    } else if (e.event === 'notification') this.add(data as Notification, true);
    else if (e.event === 'dismiss') this.remove((data as { id: string }).id);
  }

  private add(n: Notification, announce: boolean): void {
    if (!n?.id || this.items.has(n.id) || this.closed.has(n.id)) return;
    const left = remaining(n);
    if (left <= 0) return;
    this.items.set(n.id, { n, left, since: Date.now(), paused: false });
    if (announce) {
      const region = n.urgency === 'critical' ? this.alert : this.live;
      region.textContent = `${LABEL[n.urgency]}: ${n.title}${n.message ? '. ' + n.message : ''}`;
    }
    this.layout();
  }

  /** Draws the first MAX_SHOWN in their order; the others wait without a clock */
  private layout(): void {
    const list = ordered([...this.items.values()].map((s) => s.n));
    const visible = new Set(list.slice(0, MAX_SHOWN).map((n) => n.id));
    for (const s of this.items.values()) {
      if (!visible.has(s.n.id) && s.el) {
        clearTimeout(s.timer);
        // waiting, its clock stops where it was
        if (s.left !== Infinity && !s.paused) s.left = Math.max(0, s.left - (Date.now() - s.since));
        s.el.remove();
        s.el = undefined;
      }
    }
    this.box.querySelector('.more')?.remove();
    // in place: a notification already shown is not moved (that would start its animation anew)
    list.slice(0, MAX_SHOWN).forEach((n, i) => {
      const s = this.items.get(n.id)!;
      const fresh = !s.el;
      if (fresh) s.el = this.render(n);
      const at = this.box.children[i] ?? null;
      if (at !== s.el) this.box.insertBefore(s.el!, at);
      if (fresh) this.run(s);
    });
    const more = list.length - MAX_SHOWN;
    if (more > 0) this.box.insertAdjacentHTML('beforeend', `<div class="more">+${more} weitere</div>`);
  }

  private render(n: Notification): HTMLElement {
    const el = document.createElement('article');
    el.className = `notice ${n.urgency}`;
    el.dataset.id = n.id;
    el.innerHTML = `<span class="ic" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON[n.urgency]}</svg></span>
      <div class="hd"><span class="t"></span></div>
      <button class="x" aria-label="Schließen" title="Schließen">✕</button>
      ${n.message ? '<div class="m"></div>' : ''}
      <div class="meta"></div>
      ${n.duration ? '<span class="bar"></span>' : ''}`;
    el.querySelector('.t')!.textContent = n.title;
    if (n.message) el.querySelector('.m')!.textContent = n.message;
    const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' }).format(n.created);
    el.querySelector('.meta')!.textContent = `${LABEL[n.urgency]} · ${time}${n.sender ? ' · ' + n.sender : ''}`;
    el.setAttribute('aria-label', `${LABEL[n.urgency]}: ${n.title}`);
    return el;
  }

  /** Lets its time run: the bar shrinks, at the end it goes */
  private run(s: Shown): void {
    clearTimeout(s.timer);
    if (s.left === Infinity || s.paused || !s.el) return;
    const bar = s.el.querySelector<HTMLElement>('.bar');
    if (bar) {
      const total = s.n.duration * 1000;
      bar.style.transition = 'none';
      bar.style.transform = `scaleX(${s.left / total})`;
      void bar.offsetWidth;
      bar.style.transition = `transform ${s.left}ms linear`;
      bar.style.transform = 'scaleX(0)';
    }
    s.since = Date.now();
    s.timer = setTimeout(() => this.remove(s.n.id), s.left);
  }

  private hold(e: Event, on: boolean): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.notice');
    const s = el && this.items.get(el.dataset.id!);
    if (!s || s.left === Infinity || s.paused === on) return;
    // leaving towards a child of the same notification is no leaving
    const to = (e as PointerEvent | FocusEvent).relatedTarget as Node | null;
    if (!on && to && el!.contains(to)) return;
    s.paused = on;
    if (on) {
      clearTimeout(s.timer);
      s.left = Math.max(0, s.left - (Date.now() - s.since));
      const bar = el!.querySelector<HTMLElement>('.bar');
      if (bar) {
        bar.style.transition = 'none';
        bar.style.transform = `scaleX(${s.left / (s.n.duration * 1000)})`;
      }
    } else this.run(s);
  }

  private onClick = (e: Event) => {
    const x = (e.target as HTMLElement).closest('.x');
    const el = x?.closest<HTMLElement>('.notice');
    if (!el) return;
    const id = el.dataset.id!;
    this.closed.add(id);
    this.saveClosed();
    this.remove(id);
  };

  private remove(id: string): void {
    const s = this.items.get(id);
    if (!s) return;
    this.items.delete(id);
    clearTimeout(s.timer);
    const el = s.el;
    if (el) {
      el.classList.add('out');
      setTimeout(() => {
        el.remove();
        this.layout();
      }, 220);
    } else this.layout();
  }

  private loadClosed(): Set<string> {
    try {
      const list = JSON.parse(localStorage.getItem(CLOSED) ?? '[]');
      return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
    } catch {
      return new Set();
    }
  }

  private saveClosed(): void {
    try {
      localStorage.setItem(CLOSED, JSON.stringify([...this.closed].slice(-200)));
    } catch {
      /* private mode: it is shown again after a reload */
    }
  }
}
