/**
 * The persistent messages on the launcher: what holds for as long as a condition does, handed in
 * through the DDSR service `LauncherMessages` (portal/server/messages.mjs).
 *
 * - In the middle of the start page, below clock and greeting, all of them: urgent ones first,
 *   then the oldest. They are part of the page, so they never cover the clock or the bar.
 * - No clock runs: a message goes when its sender clears it or a user acknowledges it. The button
 *   acknowledges it for everybody; a message without one only the sender takes away.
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
  /** When a user acknowledged it, and who */
  acknowledged?: number;
  acknowledgedBy?: string;
  /** When its sender cleared it */
  cleared?: number;
}

export const ACKNOWLEDGE = '/api/messages/acknowledge';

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
.standing{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;gap:12px;width:min(600px,100%);margin:clamp(16px,3.5vh,36px) 0 14px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.28) transparent}
.standing:empty{display:none}
.standing .msg{flex:none;display:grid;grid-template-columns:auto 1fr auto;gap:2px 16px;align-items:center;padding:16px 18px;border-radius:20px;color:#fff;
  background:rgba(18,22,30,.66);-webkit-backdrop-filter:blur(22px) saturate(1.5);backdrop-filter:blur(22px) saturate(1.5);
  border:1.5px solid var(--c)}
.standing .msg.low{--c:rgba(148,163,184,.55);--u:linear-gradient(145deg,#94a3b8,#64748b)}
.standing .msg.normal{--c:rgba(96,165,250,.6);--u:linear-gradient(145deg,#60a5fa,#2563eb)}
.standing .msg.high{--c:rgba(251,191,36,.75);--u:linear-gradient(145deg,#fbbf24,#d97706)}
.standing .msg.critical{--c:rgba(248,113,113,.9);--u:linear-gradient(145deg,#f87171,#dc2626);background:rgba(70,12,16,.76)}
.standing .ic{width:46px;height:46px;border-radius:14px;display:grid;place-items:center;background:var(--u)}
.standing .ic svg{width:27px;height:27px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.standing .t{font-weight:650;font-size:20px;line-height:1.3;overflow-wrap:anywhere}
.standing .m{margin-top:2px;font-size:15.5px;line-height:1.4;opacity:.9;white-space:pre-line;overflow-wrap:anywhere}
.standing .meta{margin-top:3px;font-size:12.5px;opacity:.68}
.standing button{appearance:none;border:0;border-radius:999px;padding:11px 18px;font:inherit;font-size:14.5px;font-weight:600;color:#fff;background:rgba(255,255,255,.2);cursor:pointer}
.standing button:hover,.standing button:focus-visible{background:rgba(255,255,255,.34);outline:none}
.standing button:disabled{opacity:.5;cursor:default}
@media (max-width:640px){.standing .msg{padding:14px;gap:10px 12px}.standing .t{font-size:17.5px}.standing .m{font-size:14.5px}.standing button{grid-column:2/4;justify-self:end;padding:10px 18px}}
`;

export class MessageView {
  private readonly box: HTMLElement;
  private readonly live: HTMLElement;
  private list: Message[] = [];
  /** The ids announced to a screen reader; none before the first list */
  private known?: Set<string>;
  private readonly off: () => void;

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
    this.box.addEventListener('click', this.onClick);
    const listener = ({ event, data }: { event: string; data: unknown }) => {
      if (event === 'messages' && Array.isArray(data)) this.show(data as Message[]);
    };
    view.listeners.add(listener);
    this.off = () => view.listeners.delete(listener);
  }

  destroy(): void {
    this.off();
    this.box.remove();
    this.live.remove();
  }

  private show(list: Message[]): void {
    const fresh = this.known ? list.filter((n) => !this.known!.has(n.id)) : [];
    if (fresh.length) this.live.textContent = fresh.map((n) => `${LABEL[n.urgency]}: ${n.title}${n.message ? '. ' + n.message : ''}`).join('. ');
    this.known = new Set(list.map((n) => n.id));
    this.list = orderedMessages(list);
    this.render();
  }

  private render(): void {
    // drawn anew with every change: the focus goes back to where it was
    const active = (this.box.getRootNode() as ShadowRoot).activeElement as HTMLElement | null;
    const focused = active && this.box.contains(active) ? active.closest<HTMLElement>('.msg')?.dataset.id : undefined;
    this.box.replaceChildren(...this.list.map((n) => this.draw(n)));
    if (focused) [...this.box.querySelectorAll<HTMLElement>('.msg')].find((e) => e.dataset.id === focused)?.querySelector('button')?.focus();
  }

  private draw(n: Message): HTMLElement {
    const el = document.createElement('article');
    el.className = `msg ${n.urgency}`;
    el.dataset.id = n.id;
    el.setAttribute('aria-label', `${LABEL[n.urgency]}: ${n.title}`);
    el.innerHTML = `<span class="ic" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON[n.urgency] ?? ICON.normal}</svg></span>
      <div><div class="t"></div>${n.message ? '<div class="m"></div>' : ''}<div class="meta"></div></div>
      ${n.acknowledgeable ? '<button type="button">Bestätigen</button>' : ''}`;
    el.querySelector('.t')!.textContent = n.title;
    if (n.message) el.querySelector('.m')!.textContent = n.message;
    el.querySelector('.meta')!.textContent = `${sinceOf(n.created)}${n.sender ? ' · ' + n.sender : ''}`;
    return el;
  }

  private onClick = async (e: Event) => {
    const button = (e.target as HTMLElement).closest('button');
    const id = button?.closest<HTMLElement>('.msg')?.dataset.id;
    if (!button || !id) return;
    button.disabled = true;
    try {
      const r = await this.call(`${ACKNOWLEDGE}?id=${encodeURIComponent(id)}`, { method: 'POST' });
      // 404: cleared in the meantime
      if (!r.ok && r.status !== 404) throw new Error(String(r.status));
      this.list = this.list.filter((n) => n.id !== id);
      this.render();
    } catch {
      button.disabled = false;
      button.textContent = 'Nochmal versuchen';
    }
  };
}
