/**
 * The persistent messages on the launcher: what holds for as long as a condition does, handed in
 * through the DDSR service `LauncherMessages` (portal/server/messages.mjs).
 *
 * - In the middle of the start page, below clock and greeting, all of them: urgent ones first,
 *   then the oldest. They are part of the page, so they never cover the clock or the bar.
 * - No clock runs: a message goes when its sender clears it or a user acknowledges it. Its buttons
 *   are the ones its sender named ("Fenster geschlossen", "Ignorieren"; without: "Bestätigen"):
 *   every one acknowledges it for everybody, and the sender learns which. A message without
 *   buttons only the sender takes away.
 * - They come through the stream of NotificationView, as the event `messages`: always the whole list.
 */
import { ICON, LABEL, type Call, type NotificationView, type Urgency } from './notifications';

export interface Message {
  id: string;
  title: string;
  message?: string;
  urgency: Urgency;
  /** Since when it holds */
  created: number;
  sender?: string;
  persistent: true;
  acknowledgeable: boolean;
  /** The buttons, each of them acknowledges; the first is the main one */
  actions: string[];
  /** When a user acknowledged it, who, and with which button */
  acknowledged?: number;
  acknowledgedBy?: string;
  acknowledgedWith?: string;
  /** When its sender cleared it */
  cleared?: number;
}

export const ACKNOWLEDGE = '/api/messages/acknowledge';


/**
 * The messages put into the background on this device: they stay open, the sender hears nothing,
 * only the start page leaves them out; the page of notifications lists them and brings them back.
 */
export const tucked = new (class Tucked extends EventTarget {
  private readonly key = 'portal.launcher.tucked';
  private ids = new Set<string>();

  constructor() {
    super();
    try {
      const list = JSON.parse(localStorage.getItem(this.key) ?? '[]') as unknown;
      if (Array.isArray(list)) this.ids = new Set(list.filter((x): x is string => typeof x === 'string'));
    } catch {
      /* none */
    }
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Into the background, or back onto the start page */
  set(id: string, tucked: boolean): void {
    if (tucked === this.ids.has(id)) return;
    if (tucked) this.ids.add(id);
    else this.ids.delete(id);
    this.save();
    this.dispatchEvent(new Event('change'));
  }

  /** Forgets those that are no longer open */
  keep(open: Iterable<string>): void {
    const still = new Set(open);
    const before = this.ids.size;
    this.ids = new Set([...this.ids].filter((id) => still.has(id)));
    if (this.ids.size !== before) this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.ids]));
    } catch {
      /* private mode */
    }
  }
})();

const TUCK = '<path d="M6 9l6 6 6-6"/>';
const CHECK = '<path d="M5 12.5l4.5 4.5L19 7.5"/>';
/** How long an acknowledged message shows its tick before it goes, in ms */
const TICK_MS = 650;
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** How far the messages fade out at an edge of the list beyond which there are more, in px */
const FADE = 64;

/** Urgent ones first, then the one that holds the longest */
export function orderedMessages(list: Message[]): Message[] {
  const rank: Record<Urgency, number> = { critical: 0, high: 1, normal: 2, low: 3 };
  return [...list].sort((a, b) => rank[a.urgency] - rank[b.urgency] || a.created - b.created);
}

/** "seit 14:05", with the date when that was not today */
export function sinceOf(created: number, now = Date.now()): string {
  const today = new Date(created).toDateString() === new Date(now).toDateString();
  const date: Intl.DateTimeFormatOptions = today ? {} : { day: 'numeric', month: 'numeric' };
  return `seit ${new Intl.DateTimeFormat('de-DE', { ...date, hour: '2-digit', minute: '2-digit' }).format(created)}`;
}

const CSS = `
.standing{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;gap:12px;width:min(600px,100%);margin:clamp(16px,3.5vh,36px) 0 14px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:transparent transparent;transition:scrollbar-color .2s}
.standing:hover,.standing:focus-within{scrollbar-color:rgba(255,255,255,.28) transparent}
.standing:empty{display:none}
.standing .msg{position:relative;transition:background-color .25s,box-shadow .25s}
.standing .msg.done{background:rgba(22,101,52,.3);box-shadow:inset 0 0 0 1px rgba(134,239,172,.45)}
.standing .ok{display:flex;align-items:center;gap:7px;font-weight:650;font-size:15px;color:#dcfce7;animation:ok-in .25s ease-out}
.standing .ok svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
@keyframes ok-in{from{opacity:0;transform:scale(.85)}}
.standing button.tuck{width:40px;height:40px;padding:0;display:grid;place-items:center;background:transparent;box-shadow:inset 0 0 0 1px rgba(255,255,255,.2);opacity:.75}
.standing button.tuck svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.standing button.tuck:hover,.standing button.tuck:focus-visible{opacity:1;background:rgba(255,255,255,.14)}
/* more above or below than shows: the messages at the edge fade out instead of being cut. On each
   message, not on the list: a mask there would take the picture away from their blur */
.standing .msg.edge{-webkit-mask-image:var(--mask);mask-image:var(--mask)}
.standing .msg{flex:none;display:grid;grid-template-columns:auto 1fr auto;gap:2px 16px;align-items:center;padding:16px 18px;border-radius:20px;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.3);
  background:rgba(10,14,22,.24);-webkit-backdrop-filter:blur(40px) saturate(1.6);backdrop-filter:blur(40px) saturate(1.6);
  border:1px solid rgba(255,255,255,.12)}
.standing .msg.low{--t:rgba(148,163,184,.2);--s:#cbd5e1}
.standing .msg.normal{--t:rgba(96,165,250,.2);--s:#93c5fd}
.standing .msg.high{--t:rgba(251,191,36,.2);--s:#fcd34d}
.standing .msg.critical{--t:rgba(248,113,113,.22);--s:#fca5a5}
.standing .ic{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:var(--t)}
.standing .ic svg{width:22px;height:22px;fill:none;stroke:var(--s);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;filter:none}
.standing .t{font-weight:650;font-size:20px;line-height:1.3;overflow-wrap:anywhere}
.standing .m{margin-top:2px;font-size:15.5px;line-height:1.4;opacity:.9;white-space:pre-line;overflow-wrap:anywhere}
.standing .meta{margin-top:3px;font-size:12.5px;opacity:.8}
.standing .acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;max-width:260px}
.standing button.main{background:rgba(255,255,255,.92);color:#0f172a;text-shadow:none}
.standing button.main:hover,.standing button.main:focus-visible{background:#fff}
.standing button{appearance:none;border:0;border-radius:999px;padding:11px 18px;font:inherit;font-size:14.5px;font-weight:600;color:#fff;background:rgba(12,16,24,.38);cursor:pointer}
.standing button:hover,.standing button:focus-visible{background:rgba(12,16,24,.55);outline:none}
.standing button:disabled{opacity:.5;cursor:default}
@media (max-width:640px){.standing .msg{padding:14px;gap:10px 12px}.standing .t{font-size:17.5px}.standing .m{font-size:14.5px}.standing .acts{grid-column:2/4;justify-self:end;max-width:none}.standing button{padding:10px 18px}}
`;

export class MessageView {
  private readonly box: HTMLElement;
  private readonly live: HTMLElement;
  private list: Message[] = [];
  /** The ids announced to a screen reader; none before the first list */
  private known?: Set<string>;
  private readonly off: () => void;
  private readonly resized: ResizeObserver;
  /** Messages that go with a moment of their own first (the tick of an acknowledgement) */
  private readonly holds = new Map<string, Promise<void>>();
  private painting = false;
  private again = false;
  private painted = false;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(
    root: ShadowRoot | HTMLElement,
    /** The element of the page it stands below */
    above: HTMLElement,
    private readonly call: Call,
    view: NotificationView,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    root.append(style);
    this.box = document.createElement('section');
    this.box.className = 'standing';
    this.box.setAttribute('aria-label', 'Dauerhafte Meldungen');
    this.live = document.createElement('div');
    this.live.setAttribute('role', 'status');
    this.live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
    above.after(this.box, this.live);
    tucked.addEventListener('change', this.render);
    this.box.addEventListener('click', this.onClick);
    this.box.addEventListener('scroll', this.edges, { passive: true });
    this.resized = new ResizeObserver(this.edges);
    this.resized.observe(this.box);
    const listener = ({ event, data }: { event: string; data: unknown }) => {
      if (event === 'messages' && Array.isArray(data)) this.show(data as Message[]);
    };
    view.listeners.add(listener);
    this.off = () => view.listeners.delete(listener);
  }

  destroy(): void {
    this.off();
    this.resized.disconnect();
    tucked.removeEventListener('change', this.render);
    this.box.remove();
    this.live.remove();
  }

  private show(list: Message[]): void {
    const fresh = this.known ? list.filter((n) => !this.known!.has(n.id)) : [];
    if (fresh.length) this.live.textContent = fresh.map((n) => `${LABEL[n.urgency]}: ${n.title}${n.message ? '. ' + n.message : ''}`).join('. ');
    this.known = new Set(list.map((n) => n.id));
    tucked.keep(this.known);
    this.list = orderedMessages(list);
    this.render();
  }

  /** Draws the list anew; one after the other, so that those that go can go slowly */
  private render = (): void => {
    if (this.painting) {
      this.again = true;
      return;
    }
    this.painting = true;
    void (async () => {
      try {
        do {
          this.again = false;
          await this.paint();
        } while (this.again);
      } finally {
        this.painting = false;
      }
    })();
  };

  private async paint(): Promise<void> {
    const shown = this.list.filter((n) => !tucked.has(n.id));
    const ids = new Set(shown.map((n) => n.id));
    const before = [...this.box.querySelectorAll<HTMLElement>('.msg')];
    const had = new Set(before.map((el) => el.dataset.id));
    await Promise.all(before.filter((el) => !ids.has(el.dataset.id!)).map((el) => this.leave(el)));
    // drawn anew with every change: the focus goes back to where it was
    const active = (this.box.getRootNode() as ShadowRoot).activeElement as HTMLElement | null;
    const focused = active && this.box.contains(active) ? active.closest<HTMLElement>('.msg')?.dataset.id : undefined;
    this.box.replaceChildren(...shown.map((n) => this.draw(n)));
    if (this.painted && !this.still)
      for (const el of this.box.querySelectorAll<HTMLElement>('.msg'))
        if (!had.has(el.dataset.id))
          el.animate([{ opacity: 0, transform: 'translateY(10px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    this.painted = true;
    if (focused) [...this.box.querySelectorAll<HTMLElement>('.msg')].find((e) => e.dataset.id === focused)?.querySelector('button')?.focus();
    this.edges();
  }

  /** A message goes: after its tick, if it has one; downwards when it was put away; folded up */
  private async leave(el: HTMLElement): Promise<void> {
    const id = el.dataset.id!;
    await this.holds.get(id);
    this.holds.delete(id);
    if (this.still || !el.isConnected) return;
    const h = el.offsetHeight;
    const away = el.dataset.leave === 'tuck';
    el.style.overflow = 'hidden';
    await el.animate(
      [
        { height: `${h}px`, opacity: 1, transform: 'none' },
        { height: `${h}px`, opacity: 0.5, transform: away ? 'translateY(18px) scale(.95)' : 'scale(.97)', offset: 0.45 },
        { height: '0px', paddingTop: '0px', paddingBottom: '0px', marginTop: '-12px', opacity: 0, transform: away ? 'translateY(28px) scale(.92)' : 'scale(.94)' },
      ],
      { duration: 420, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' },
    ).finished.catch(() => {});
  }

  private draw(n: Message): HTMLElement {
    const el = document.createElement('article');
    el.className = `msg ${n.urgency}`;
    el.dataset.id = n.id;
    el.setAttribute('aria-label', `${LABEL[n.urgency]}: ${n.title}`);
    el.innerHTML = `<span class="ic" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON[n.urgency] ?? ICON.normal}</svg></span>
      <div><div class="t"></div>${n.message ? '<div class="m"></div>' : ''}<div class="meta"></div></div>
      <div class="acts"></div>`;
    el.querySelector('.t')!.textContent = n.title;
    const acts = el.querySelector('.acts');
    const actions = n.acknowledgeable ? (n.actions?.length ? n.actions : ['Bestätigen']) : [];
    actions.forEach((action, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = action;
      b.dataset.action = action;
      // one button is just "acknowledge"; of several, the first is the main one
      if (i === 0 && actions.length > 1) b.className = 'main';
      acts?.append(b);
    });
    // last in the row: into the background, the sender hears nothing of it
    const tuck = document.createElement('button');
    tuck.type = 'button';
    tuck.className = 'tuck';
    tuck.title = 'Ausblenden: nur noch auf der Seite der Benachrichtigungen';
    tuck.setAttribute('aria-label', 'Ausblenden');
    tuck.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${TUCK}</svg>`;
    acts?.append(tuck);
    if (n.message) el.querySelector('.m')!.textContent = n.message;
    el.querySelector('.meta')!.textContent = `${sinceOf(n.created)}${n.sender ? ' · ' + n.sender : ''}`;
    return el;
  }

  /** Fades out the messages where more is hidden above or below */
  private edges = () => {
    const { scrollTop, scrollHeight, clientHeight } = this.box;
    const above = scrollTop > 2 ? FADE : 0;
    const below = scrollTop + clientHeight < scrollHeight - 2 ? FADE : 0;
    const box = this.box.getBoundingClientRect();
    for (const el of this.box.querySelectorAll<HTMLElement>('.msg')) {
      const r = el.getBoundingClientRect();
      // where the edges of the list lie on this message, from its top
      const top = box.top - r.top;
      const bottom = box.bottom - r.top;
      const touched = (above && top + above > 0 && top < r.height) || (below && bottom - below < r.height && bottom > 0);
      el.classList.toggle('edge', !!touched);
      if (touched) el.style.setProperty('--mask', `linear-gradient(to bottom,transparent ${top}px,#000 ${top + above}px,#000 ${bottom - below}px,transparent ${bottom}px)`);
      else el.style.removeProperty('--mask');
    }
  };

  /** A short word under the buttons of a message */
  private say(card: HTMLElement, text: string): void {
    card.querySelector('.fail')?.remove();
    const note = document.createElement('div');
    note.className = 'meta fail';
    note.textContent = text;
    card.querySelector('.meta')?.after(note);
  }

  private onClick = async (e: Event) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    const card = button?.closest<HTMLElement>('.msg');
    const id = card?.dataset.id;
    if (!button || !card || !id) return;
    if (button.classList.contains('tuck')) {
      card.dataset.leave = 'tuck';
      return tucked.set(id, true);
    }
    const buttons = [...card.querySelectorAll<HTMLButtonElement>('button')];
    buttons.forEach((b) => (b.disabled = true));
    const action = button.dataset.action ?? '';
    // the tick at once; the message goes when the server agreed and the tick was seen
    const acts = card.querySelector<HTMLElement>('.acts');
    const was = acts ? [...acts.childNodes] : [];
    card.classList.add('done');
    acts?.replaceChildren(Object.assign(document.createElement('span'), { className: 'ok', innerHTML: `<svg viewBox="0 0 24 24" aria-hidden="true">${CHECK}</svg>` }));
    acts?.querySelector('.ok')?.append(action);
    this.holds.set(id, sleep(this.still ? 0 : TICK_MS));
    try {
      const r = await this.call(`${ACKNOWLEDGE}?id=${encodeURIComponent(id)}&action=${encodeURIComponent(action)}`, { method: 'POST' });
      // 404: cleared in the meantime
      if (!r.ok && r.status !== 404) throw new Error(String(r.status));
      this.list = this.list.filter((n) => n.id !== id);
      this.render();
    } catch {
      this.holds.delete(id);
      card.classList.remove('done');
      acts?.replaceChildren(...was);
      buttons.forEach((b) => (b.disabled = false));
      this.say(card, 'Hat nicht geklappt – bitte nochmal versuchen');
    }
  };
}
