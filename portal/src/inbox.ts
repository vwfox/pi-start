/**
 * The page left of the start page: all notifications of the last 30 days, newest first, by day.
 *
 * - There by a swipe to the right (finger or mouse), a sideways swipe on the touchpad, the bell
 *   at the top, or the arrow key left; back the same way the other direction, or Escape.
 * - The bell counts what came since the page was last looked at.
 * - "Leeren" clears the list in this browser only: the server keeps the history for everybody.
 * - New ones and dismissals arrive live, through the stream of NotificationView.
 */
import { ACKNOWLEDGE, orderedMessages, tucked, type Message } from './messages';
import { ICON, LABEL, type Call, type Notification, type NotificationView } from './notifications';

export const HISTORY = '/api/notifications/history';
const SEEN = 'portal.launcher.seen';
const CLEARED = 'portal.launcher.cleared';
const TAB = 'portal.launcher.tab';

/** The two tabs: the notifications, and the messages that wait for a button */
export type Tab = 'notifications' | 'open';

/** Which entries a tab lists: the notifications; the messages, the open ones apart, urgent ones first */
export function ofTab<T extends Entry>(list: T[], tab: Tab, now = Date.now()): { open: T[]; done: T[] } {
  if (tab === 'notifications') return { open: list.filter((n) => !('persistent' in n)), done: [] };
  const messages = list.filter((n) => 'persistent' in n).sort((a, b) => b.created - a.created);
  // the open ones as on the start page: urgent ones first
  return { open: orderedMessages(messages.filter((n) => stateOf(n, now) === 'open') as unknown as Message[]) as unknown as T[], done: messages.filter((n) => stateOf(n, now) !== 'open') };
}

const BELL = '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>';
const BACK = '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>';

/** A line of the list: a notification, or a persistent message */
export type Entry = Notification | Message;

/** The state of a notification or message in the list */
export function stateOf(n: Entry, now = Date.now()): 'open' | 'dismissed' | 'over' | 'acknowledged' {
  if ('persistent' in n) return n.cleared ? 'over' : n.acknowledged ? 'acknowledged' : 'open';
  if (n.dismissed) return 'dismissed';
  return n.expires > now ? 'open' : 'over';
}

/** The heading of a day: today, yesterday, or the date */
export function dayOf(time: number, now = Date.now()): string {
  const day = (t: number) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((day(now) - day(time)) / 86_400_000);
  if (days === 0) return 'Heute';
  if (days === 1) return 'Gestern';
  return new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', ...(days > 300 ? { year: 'numeric' } : {}) }).format(time);
}

/** Newest first, grouped by day */
export function byDay<T extends Entry>(list: T[], now = Date.now()): Array<{ day: string; items: T[] }> {
  const groups: Array<{ day: string; items: T[] }> = [];
  for (const n of [...list].sort((a, b) => b.created - a.created)) {
    const day = dayOf(n.created, now);
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(n);
  }
  return groups;
}

const CSS = `
.launcher-body{touch-action:pan-y}
.launcher-body .page,.launcher-body .inbox{transition:transform .38s cubic-bezier(.2,.8,.2,1)}
.launcher-body.dragging .page,.launcher-body.dragging .inbox{transition:none}
.launcher-body.dragging{user-select:none;-webkit-user-select:none;cursor:grabbing}
.launcher-body .page{transform:translateX(calc(var(--pos,0) * 100%))}
.inbox{position:absolute;inset:0;z-index:5;transform:translateX(calc((var(--pos,0) - 1) * 100%));display:flex;flex-direction:column;
  padding:max(14px,env(safe-area-inset-top)) 18px max(14px,env(safe-area-inset-bottom));
  background:linear-gradient(90deg,rgba(8,12,20,.55),rgba(8,12,20,.35));-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3)}
.launcher-body:not(.left):not(.dragging) .inbox{visibility:hidden;transition:transform .38s cubic-bezier(.2,.8,.2,1),visibility 0s .38s}
.inbox>header{display:flex;align-items:center;gap:10px;max-width:760px;width:100%;margin:0 auto;padding:2px 0 14px}
.inbox h2{margin:0;font-size:22px;font-weight:600;flex:1;text-shadow:0 1px 3px rgba(0,0,0,.4)}
.inbox>header .pill{font-size:12.5px}
.inbox>header .pill[hidden]{display:none}
.inbox h2 small{font-size:13px;font-weight:400;opacity:.65;margin-left:8px}
.inbox .tabs{display:flex;gap:4px;max-width:760px;width:100%;margin:0 auto 14px;padding:4px;border-radius:999px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.1);width:fit-content;align-self:center}
.inbox .tabs button{appearance:none;border:0;border-radius:999px;padding:7px 16px;font:inherit;font-size:13.5px;font-weight:600;color:#fff;background:transparent;opacity:.75;cursor:pointer;display:flex;align-items:center;gap:7px}
.inbox .tabs button:hover{opacity:1}
.inbox .tabs button[aria-selected="true"]{background:rgba(255,255,255,.18);opacity:1}
.inbox .tabs button:focus-visible{outline:2px solid rgba(255,255,255,.6);outline-offset:1px}
.inbox .tabs .count{min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#ef4444;font-size:11px;line-height:18px;text-align:center}
.inbox .tabs .count[hidden]{display:none}
.inbox .item .acts{grid-column:2/4;display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.inbox .item .acts button{appearance:none;border:0;border-radius:999px;padding:8px 15px;font:inherit;font-size:13.5px;font-weight:600;color:#fff;background:rgba(255,255,255,.14);cursor:pointer}
.inbox .item .acts button:hover,.inbox .item .acts button:focus-visible{background:rgba(255,255,255,.26);outline:none}
.inbox .item .acts button.away{background:transparent;border:1px solid rgba(255,255,255,.22);margin-left:auto}
.inbox .chip.tucked{background:rgba(148,163,184,.25)}
.inbox .item .acts button.main{background:rgba(255,255,255,.92);color:#0f172a}
.inbox .item .acts button:disabled{opacity:.5;cursor:default}
.inbox .item .fail{grid-column:2/4;font-size:12px;color:#fecaca}
.inbox .list{flex:1;overflow:auto;max-width:760px;width:100%;margin:0 auto;padding-bottom:20px;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.28) transparent}
.inbox .list:focus{outline:none}
.inbox .day{position:sticky;top:0;z-index:1;margin:14px 0 8px;font-size:12.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;opacity:.7;text-shadow:0 1px 3px rgba(0,0,0,.5)}
.inbox .day:first-child{margin-top:0}
.inbox .item{display:grid;grid-template-columns:auto 1fr auto;gap:3px 12px;padding:12px 14px;margin-bottom:8px;border-radius:16px;
  background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.1)}
.inbox .item .ic{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;grid-row:span 3;background:var(--u)}
.inbox .item .ic svg{width:19px;height:19px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.inbox .item .t{font-weight:620;font-size:15px;line-height:1.3;overflow-wrap:anywhere}
.inbox .item .when{font-size:12px;opacity:.6;white-space:nowrap;font-variant-numeric:tabular-nums}
.inbox .item .m{grid-column:2/4;font-size:13.5px;line-height:1.45;opacity:.85;white-space:pre-line;overflow-wrap:anywhere}
.inbox .item .meta{grid-column:2/4;display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11.5px;opacity:.7}
.inbox .chip{padding:1px 8px;border-radius:999px;background:rgba(255,255,255,.12)}
.inbox .chip.open{background:rgba(74,222,128,.22);color:#bbf7d0}
.inbox .item.over,.inbox .item.dismissed,.inbox .item.acknowledged{opacity:.72}
.inbox .item.low{--u:linear-gradient(145deg,#94a3b8,#64748b)}
.inbox .item.normal{--u:linear-gradient(145deg,#60a5fa,#2563eb)}
.inbox .item.high{--u:linear-gradient(145deg,#fbbf24,#d97706)}
.inbox .item.critical{--u:linear-gradient(145deg,#f87171,#dc2626);border-color:rgba(248,113,113,.4)}
.inbox .empty{margin:12vh auto 0;text-align:center;opacity:.7;font-size:15px}
.inbox .empty svg{display:block;margin:0 auto 12px;width:42px;height:42px;fill:none;stroke:#fff;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;opacity:.6}
.inbox .hint{max-width:760px;width:100%;margin:0 auto;font-size:12px;opacity:.55;text-align:center}
#bell{position:relative}
#bell .badge{position:absolute;top:-5px;right:-5px;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#ef4444;
  font-size:11px;font-weight:700;line-height:18px;text-align:center;box-shadow:0 0 0 2px rgba(0,0,0,.25)}
#bell .badge[hidden]{display:none}
@media (prefers-reduced-motion:reduce){.launcher-body .page,.launcher-body .inbox{transition:none}}
`;

export class Inbox {
  private readonly pane: HTMLElement;
  private readonly bell: HTMLButtonElement;
  private list: Entry[] = [];
  private loaded = false;
  private open = false;
  /** The tab shown; until the user picks one, the open messages when there are any */
  private tab?: Tab = (() => {
    const t = localStorage.getItem(TAB);
    return t === 'open' || t === 'notifications' ? t : undefined;
  })();
  private readonly offs: Array<() => void> = [];

  constructor(
    root: ShadowRoot,
    private readonly body: HTMLElement,
    private readonly call: Call,
    private readonly view?: NotificationView,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    root.append(style);

    this.pane = document.createElement('section');
    this.pane.className = 'inbox';
    this.pane.id = 'inbox';
    this.pane.setAttribute('aria-label', 'Alle Benachrichtigungen');
    this.pane.innerHTML = `<header>
        <h2>Benachrichtigungen<small id="inbox-n"></small></h2>
        <button class="pill" id="inbox-clear" title="Die Liste in diesem Browser leeren">Leeren</button>
        <button class="pill" id="inbox-back" title="Zur Startseite" aria-label="Zur Startseite"><svg viewBox="0 0 24 24">${BACK}</svg></button>
      </header>
      <div class="tabs" role="tablist" aria-label="Art">
        <button type="button" role="tab" id="tab-notifications" data-tab="notifications" aria-controls="inbox-list">Benachrichtigungen</button>
        <button type="button" role="tab" id="tab-open" data-tab="open" aria-controls="inbox-list">Offen<span class="count" hidden></span></button>
      </div>
      <div class="list" id="inbox-list" tabindex="-1" role="tabpanel"></div>
      <p class="hint">Nach links wischen oder → für die Startseite</p>`;
    body.append(this.pane);

    this.bell = document.createElement('button');
    this.bell.className = 'pill';
    this.bell.id = 'bell';
    this.bell.title = 'Alle Benachrichtigungen';
    this.bell.setAttribute('aria-label', 'Alle Benachrichtigungen');
    this.bell.setAttribute('aria-controls', 'inbox');
    this.bell.setAttribute('aria-expanded', 'false');
    this.bell.innerHTML = `<svg viewBox="0 0 24 24">${BELL}</svg><span class="badge" hidden></span>`;
    body.querySelector('.corners .right')?.prepend(this.bell);

    this.on(this.bell, 'click', () => this.show(true));
    this.on(this.pane.querySelector('#inbox-back')!, 'click', () => this.show(false));
    this.on(this.pane.querySelector('#inbox-clear')!, 'click', () => this.clear());
    this.on(this.pane.querySelector('.tabs')!, 'click', (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined;
      if (tab) this.pick(tab);
    });
    this.on(this.pane.querySelector('.tabs')!, 'keydown', (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== 'ArrowLeft' && k !== 'ArrowRight') return;
      // the arrows go from tab to tab here, not from page to page
      e.stopPropagation();
      e.preventDefault();
      this.pick(this.current() === 'open' ? 'notifications' : 'open');
      this.pane.querySelector<HTMLElement>(`#tab-${this.current()}`)!.focus();
    });
    this.on(this.pane.querySelector('#inbox-list')!, 'click', (e) => void this.onAction(e));
    this.on(tucked, 'change', () => this.render());
    this.wireGestures();
    if (view) {
      const listener = (e: { event: string; data: unknown }) => this.onEvent(e);
      view.listeners.add(listener);
      this.offs.push(() => view.listeners.delete(listener));
    }
    void this.load();
  }

  destroy(): void {
    this.offs.forEach((off) => off());
    this.pane.remove();
    this.bell.remove();
  }

  /** Shows the page of all notifications, or the start page again */
  show(open: boolean): void {
    this.open = open;
    this.body.classList.toggle('left', open);
    this.body.style.setProperty('--pos', open ? '1' : '0');
    this.bell.setAttribute('aria-expanded', String(open));
    this.body.querySelector('.page')?.toggleAttribute('inert', open);
    this.pane.toggleAttribute('inert', !open);
    if (this.view) this.view.hidden = open;
    if (open) {
      this.seen();
      void this.load().then(() => this.render());
      this.pane.querySelector<HTMLElement>('#inbox-list')!.focus({ preventScroll: true });
    } else if (this.pane.contains((this.body.getRootNode() as ShadowRoot).activeElement)) {
      // the focus must not stay on the page that went away
      this.bell.focus({ preventScroll: true });
    }
  }

  get shown(): boolean {
    return this.open;
  }

  private async load(): Promise<void> {
    try {
      const r = await this.call(HISTORY, { cache: 'no-store' });
      if (!r.ok) return;
      const list = (await r.json()) as unknown;
      if (Array.isArray(list)) {
        this.list = list as Entry[];
        this.loaded = true;
      }
    } catch {
      /* keep what there was */
    }
    this.render();
  }

  private onEvent({ event, data }: { event: string; data: unknown }): void {
    if (event === 'notification') {
      const n = data as Notification;
      if (!this.list.some((x) => x.id === n.id)) this.list.unshift(n);
      if (this.open) this.seen();
    } else if (event === 'dismiss') {
      const { id, dismissed } = data as { id: string; dismissed?: number };
      const n = this.list.find((x) => x.id === id);
      if (n && !('persistent' in n)) n.dismissed = dismissed ?? Date.now();
    } else if ((event === 'snapshot' || event === 'messages') && this.loaded) {
      // a new connection: what came in between; a persistent message: raised, changed or over
      return void this.load();
    }
    this.render();
  }

  /** The tab shown */
  private current(): Tab {
    if (this.tab) return this.tab;
    return ofTab(this.list, 'open').open.length ? 'open' : 'notifications';
  }

  /** Opens the page on the open messages */
  showOpen(): void {
    this.pick('open');
    this.show(true);
  }

  private pick(tab: Tab): void {
    this.tab = tab;
    try {
      localStorage.setItem(TAB, tab);
    } catch {
      /* private mode */
    }
    this.render();
    this.pane.querySelector<HTMLElement>('#inbox-list')!.scrollTop = 0;
  }

  /** A button of an open message: acknowledges it with that one, for everybody */
  private async onAction(e: Event): Promise<void> {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('.acts button');
    const item = button?.closest<HTMLElement>('.item');
    const id = item?.dataset.id;
    if (!button || !item || !id) return;
    if (button.dataset.tuck) return tucked.set(id, button.dataset.tuck === 'away');
    const buttons = [...item.querySelectorAll<HTMLButtonElement>('.acts button')];
    buttons.forEach((b) => (b.disabled = true));
    try {
      const r = await this.call(`${ACKNOWLEDGE}?id=${encodeURIComponent(id)}&action=${encodeURIComponent(button.dataset.action ?? '')}`, { method: 'POST' });
      // 404: cleared in the meantime
      if (!r.ok && r.status !== 404) throw new Error(String(r.status));
      await this.load();
    } catch {
      buttons.forEach((b) => (b.disabled = false));
      item.querySelector('.fail')?.remove();
      item.append(Object.assign(document.createElement('div'), { className: 'fail', textContent: 'Hat nicht geklappt – bitte nochmal versuchen' }));
    }
  }

  private visible(): Entry[] {
    const cleared = Number(localStorage.getItem(CLEARED) ?? 0) || 0;
    return this.list.filter((n) => n.created > cleared);
  }

  private render(): void {
    const items = this.visible();
    const now = Date.now();
    const seen = Number(localStorage.getItem(SEEN) ?? 0) || 0;
    const unread = this.open ? 0 : items.filter((n) => n.created > seen).length;
    const badge = this.bell.querySelector<HTMLElement>('.badge')!;
    badge.hidden = unread === 0;
    badge.textContent = unread > 99 ? '99+' : String(unread);
    this.bell.title = unread ? `Alle Benachrichtigungen (${unread} neu)` : 'Alle Benachrichtigungen';
    const tab = this.current();
    // the open messages count even when they were cleared from the list in this browser
    const { open: waiting } = ofTab(this.list, 'open', now);
    const count = this.pane.querySelector<HTMLElement>('.tabs .count')!;
    count.hidden = !waiting.length;
    count.textContent = String(waiting.length);
    for (const b of this.pane.querySelectorAll<HTMLElement>('.tabs [data-tab]')) {
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
      b.tabIndex = b.dataset.tab === tab ? 0 : -1;
    }
    const box = this.pane.querySelector<HTMLElement>('#inbox-list')!;
    box.setAttribute('aria-labelledby', `tab-${tab}`);
    const { open, done } = tab === 'open' ? { open: waiting, done: ofTab(items, 'open', now).done } : ofTab(items, 'notifications', now);
    const shown = open.length + done.length;
    this.pane.querySelector('#inbox-n')!.textContent = tab === 'notifications' && shown ? String(shown) : '';
    this.pane.querySelector<HTMLButtonElement>('#inbox-clear')!.hidden = tab !== 'notifications' || !shown;
    if (!shown) {
      box.innerHTML = `<div class="empty"><svg viewBox="0 0 24 24">${BELL}</svg>${tab === 'open' ? 'Keine offenen Meldungen' : 'Keine Benachrichtigungen'}</div>`;
      return;
    }
    const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
    box.replaceChildren();
    const groups =
      tab === 'open'
        ? [...(open.length ? [{ day: 'Offen', items: open }] : []), ...(done.length ? [{ day: 'Erledigt', items: done }] : [])]
        : byDay(open, now);
    for (const group of groups) {
      const h = document.createElement('h3');
      h.className = 'day';
      h.textContent = group.day;
      box.append(h);
      for (const n of group.items) {
        const state = stateOf(n, now);
        const el = document.createElement('article');
        el.className = `item ${n.urgency} ${state}`;
        el.dataset.id = n.id;
        el.innerHTML = `<span class="ic" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON[n.urgency] ?? ICON.normal}</svg></span>
          <div class="t"></div><time class="when"></time>${n.message ? '<div class="m"></div>' : ''}<div class="meta"></div>`;
        el.querySelector('.t')!.textContent = n.title;
        const when = el.querySelector('time')!;
        when.textContent = tab === 'open' && dayOf(n.created, now) !== 'Heute' ? `${dayOf(n.created, now)}, ${time.format(n.created)}` : time.format(n.created);
        when.dateTime = new Date(n.created).toISOString();
        if (n.message) el.querySelector('.m')!.textContent = n.message;
        const meta = el.querySelector('.meta')!;
        const chip = (text: string, cls = '') => {
          const c = document.createElement('span');
          c.className = `chip ${cls}`;
          c.textContent = text;
          meta.append(c);
        };
        chip(LABEL[n.urgency] ?? n.urgency);
        if (state === 'open' && tab === 'notifications') chip('aktiv', 'open');
        if ('persistent' in n && state === 'open' && tucked.has(n.id)) chip('ausgeblendet', 'tucked');
        if ('persistent' in n) {
          const at = (t: number) => (dayOf(t, now) === group.day ? time.format(t) : `${dayOf(t, now)}, ${time.format(t)}`);
          if (n.acknowledged)
            chip(`${n.acknowledgedWith && n.acknowledgedWith !== 'Bestätigen' ? `„${n.acknowledgedWith}“` : 'bestätigt'} ${at(n.acknowledged)}${n.acknowledgedBy ? ` von ${n.acknowledgedBy}` : ''}`);
          if (n.cleared) chip(`beendet ${at(n.cleared)}`);
        } else if (state === 'dismissed') chip(`zurückgenommen ${time.format(n.dismissed!)}`);
        if (n.sender) meta.append(Object.assign(document.createElement('span'), { textContent: `von ${n.sender}` }));
        if ('persistent' in n && state === 'open') {
          const acts = document.createElement('div');
          acts.className = 'acts';
          const actions = n.acknowledgeable ? (n.actions?.length ? n.actions : ['Bestätigen']) : [];
          actions.forEach((action, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = action;
            b.dataset.action = action;
            if (i === 0 && actions.length > 1) b.className = 'main';
            acts.append(b);
          });
          // not an answer: only where this device shows it
          const away = !tucked.has(n.id);
          const t = document.createElement('button');
          t.type = 'button';
          t.className = 'away';
          t.dataset.tuck = away ? 'away' : 'back';
          t.textContent = away ? 'Ausblenden' : 'Auf Startseite';
          t.title = away ? 'Nur noch hier zeigen, nicht auf der Startseite' : 'Wieder auf der Startseite zeigen';
          acts.append(t);
          el.append(acts);
        }
        box.append(el);
      }
    }
  }

  private seen(): void {
    try {
      localStorage.setItem(SEEN, String(Date.now()));
    } catch {
      /* private mode */
    }
    this.render();
  }

  private clear(): void {
    if (!confirm('Die Liste in diesem Browser leeren? Neue Benachrichtigungen erscheinen weiter.')) return;
    try {
      localStorage.setItem(CLEARED, String(Date.now()));
    } catch {
      /* private mode */
    }
    this.render();
  }

  // --- swiping ---------------------------------------------------------------------------------

  private on(target: EventTarget, type: string, listener: (e: Event) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, listener, options);
    this.offs.push(() => target.removeEventListener(type, listener, options));
  }

  /** Whether a dialog of the page is open, or the user types: then no swiping and no arrow keys */
  private busy(target?: EventTarget | null): boolean {
    if (this.body.querySelector('dialog[open]')) return true;
    const el = target as HTMLElement | null;
    return !!el?.closest?.('input, textarea, select, [contenteditable], .ichmenu:not([hidden])');
  }

  private wireGestures(): void {
    let start: { x: number; y: number; id: number; pos: number; t: number } | undefined;
    let dragging = false;
    let swallow = false;

    this.on(this.body, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (e.button !== 0 || this.busy(e.target)) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId, pos: this.open ? 1 : 0, t: performance.now() };
      dragging = false;
    });
    this.on(this.body, 'pointermove', (ev) => {
      const e = ev as PointerEvent;
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!dragging) {
        if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.3) {
          if (Math.abs(dy) > 12) start = undefined; // scrolling, not swiping
          return;
        }
        dragging = true;
        this.body.classList.add('dragging');
        getSelection()?.removeAllRanges();
        try {
          this.body.setPointerCapture(e.pointerId);
        } catch {
          /* a pointer the browser does not know any more: the swipe works without */
        }
      }
      const pos = Math.min(1, Math.max(0, start.pos + dx / this.body.clientWidth));
      this.body.style.setProperty('--pos', String(pos));
    });
    const end = (ev: Event) => {
      const e = ev as PointerEvent;
      if (!start || e.pointerId !== start.id) return;
      if (dragging) {
        const dx = e.clientX - start.x;
        const fast = Math.abs(dx) / Math.max(1, performance.now() - start.t) > 0.5;
        const pos = Math.min(1, Math.max(0, start.pos + dx / this.body.clientWidth));
        this.body.classList.remove('dragging');
        this.show(fast ? dx > 0 : pos > 0.5);
        swallow = true; // the click that ends a swipe opens nothing
        setTimeout(() => (swallow = false), 0);
      }
      start = undefined;
      dragging = false;
    };
    this.on(this.body, 'pointerup', end);
    this.on(this.body, 'pointercancel', (e) => {
      if (dragging) {
        this.body.classList.remove('dragging');
        this.show(this.open);
      }
      start = undefined;
      dragging = false;
      void e;
    });
    this.on(
      this.body,
      'click',
      (e) => {
        if (swallow) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { capture: true },
    );

    // two fingers sideways on a touchpad: a swipe, once per gesture
    let sum = 0;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    this.on(
      this.body,
      'wheel',
      (ev) => {
        const e = ev as WheelEvent;
        if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || this.busy(e.target)) return;
        e.preventDefault();
        clearTimeout(quiet);
        quiet = setTimeout(() => {
          sum = 0;
          done = false;
        }, 220);
        if (done) return;
        sum += e.deltaX;
        if (sum < -60 && !this.open) (this.show(true), (done = true));
        else if (sum > 60 && this.open) (this.show(false), (done = true));
      },
      { passive: false },
    );

    // in the launcher, or nowhere yet (the page was just opened)
    this.on(window, 'keydown', (ev) => {
      const e = ev as KeyboardEvent;
      const host = (this.body.getRootNode() as ShadowRoot).host;
      const inside = e.composedPath().includes(this.body) || document.activeElement === document.body || document.activeElement === host;
      if (!inside || !this.body.isConnected || e.altKey || e.ctrlKey || e.metaKey || this.busy(e.composedPath()[0])) return;
      if (e.key === 'ArrowLeft' && !this.open) this.show(true);
      else if ((e.key === 'ArrowRight' || e.key === 'Escape') && this.open) this.show(false);
      else return;
      e.preventDefault();
    });
  }
}
