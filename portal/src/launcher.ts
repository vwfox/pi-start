/**
 * The start page inside the portal: the page of html/index.html, in a shadow root, with the tiles
 * from the portal's menu instead of the list of ports. Clock, greeting, the pictures (photos and
 * fake-3D) and the glass bar stay as they were; the bar and the drawer show what the user may open
 * in the portal, and their own links.
 */
import {
  dockOf,
  greeting,
  initials,
  move,
  parseAddress,
  removeLink,
  saveLink,
  setColor,
  tilesOf,
  togglePin,
  type PortalApp,
  type SharedApp,
  type OwnLink,
  type Prefs,
  type Tile,
} from './apps';
import { COLORS, ICONS, type Color } from './icons';
import { RECHECK_MS } from '../../html/portal-apps.js';
import { Fake3D } from './fake3d';
import { NotificationView } from './notifications';
import { Inbox } from './inbox';
import { MessageView } from './messages';

/** Manrope, the font of html/index.html: in the portal it comes through the route, with the token */
const FONTS: Array<[file: string, range: string]> = [
  ['fonts/manrope-latin.woff2', 'U+D, U+20-7E, U+A0-FF, U+131, U+152-153, U+2C6, U+2DA, U+2DC, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2039-203A, U+2044, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215'],
  ['fonts/manrope-latin-ext.woff2', 'U+D, U+20, U+A0, U+100-113, U+116-12B, U+12E-130, U+134-137, U+139-13E, U+141-148, U+14A-14D, U+150-151, U+154-17E, U+192, U+1A0-1A1, U+1AF-1B0, U+218-21B, U+259, U+2C7, U+2DD, U+1E80-1E85, U+1E9E, U+1EF2-1EF9, U+2020, U+20A3, U+20A9-20AB, U+20AE, U+20B1, U+20B4, U+20B9-20BA, U+20BD, U+20BF'],
  ['fonts/manrope-extra.woff2', 'U+2D8-2D9, U+2DB, U+2011, U+201F, U+2021, U+2030, U+2060, U+2070, U+2074-2079, U+2080-2089, U+2190, U+2192, U+21B5, U+2202, U+2205, U+220F, U+2211, U+221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+25CA, U+E001-E003, U+E007-E009, U+FB01-FB02'],
];
let fonts: Promise<void> | undefined;

/**
 * Adds Manrope to the document once: an @font-face in a shadow root counts for nothing, and the
 * route wants the token. Without it the page keeps the fonts that follow in its list.
 */
function loadFonts(call: LauncherHost['call']): Promise<void> {
  return (fonts ??= Promise.all(
    FONTS.map(async ([file, unicodeRange]) => {
      const r = await call('/' + file);
      if (!r.ok) throw new Error(`${file}: ${r.status}`);
      const face = new FontFace('Manrope', await r.arrayBuffer(), { weight: '200 800', unicodeRange, display: 'swap' });
      document.fonts.add(await face.load());
    }),
  ).then(
    () => undefined,
    (e) => {
      console.warn('Launcher: Manrope fehlt', e);
      fonts = undefined;
    },
  ));
}

/** What the launcher needs from the portal */
export interface LauncherHost {
  /**
   * The applications: the portal's the user may open (the session endpoint, as the page of its own
   * asks it) and the launcher's own list (config/apps.json)
   */
  apps(): Promise<{ portal: PortalApp[]; shared: SharedApp[]; version?: string }>;
  /** Opens a view of the portal */
  open(view: string): void;
  /** Who is signed in, if anyone */
  user(): { name: string; email?: string } | null;
  account?: () => void;
  logout?: () => void;
  /** A call to the launcher's server (the route), with the session's token */
  call(path: string, init?: RequestInit): Promise<Response>;
}

const PIN =
  '<path d="M12 17v5"/><path d="M5 17h14v-1.8a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2z"/>';
const GRID =
  '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>';
const GEAR =
  '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>';
const CAMERA = '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';

const BODY = `
<div class="bg" id="bg0"></div><div class="bg" id="bg1"></div><div class="shade"></div>
<div class="page">
  <main class="center">
    <div class="clock" id="clock" aria-live="off">--<span class="colon">:</span>--</div>
    <div class="date" id="date"></div>
    <div class="greet" id="greet"></div>
  </main>
  <div class="spacer"></div>
  <nav class="apps" id="apps" aria-label="Anwendungen"></nav>
  <header class="corners">
    <a class="pill" id="credit" target="_blank" rel="noopener"></a>
    <span class="right">
      <span class="ich" id="ich" hidden>
        <button class="pill" id="ichBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="ichMenu">
          <span class="ava" id="ichAva" aria-hidden="true"></span><span id="ichName"></span>
        </button>
        <div class="ichmenu" id="ichMenu" role="menu" hidden>
          <div class="wer"><b id="ichVoll"></b><span id="ichInfo"></span></div>
          <a role="menuitem" href="#" id="ichKonto"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>Konto &amp; Kennwort</a>
          <a role="menuitem" href="#" id="ichAus"><svg viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>Abmelden</a>
        </div>
      </span>
      <button class="pill" id="settings" title="Leiste einrichten" aria-label="Leiste einrichten"><svg viewBox="0 0 24 24">${GEAR}</svg></button>
      <button class="pill" id="next" title="Nächstes Bild" aria-label="Nächstes Bild">
        <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>
      </button>
    </span>
  </header>
</div>
<dialog class="cfg" id="cfg"><div class="cfg-in" id="cfg-in"></div></dialog>
<dialog class="cfg drawer" id="drawer" aria-label="Alle Anwendungen"><div class="cfg-in" id="drawer-in"></div></dialog>`;

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const svg = (markup: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${markup}</svg>`;
const tileHtml = (t: { glyph: string; color: Color }) =>
  `<span class="tile" style="background:linear-gradient(145deg,${esc(t.color[0])},${esc(t.color[1])})">${svg(t.glyph)}</span>`;

/** Sizes of the bar, largest first; the first one where all tiles (plus "Alle Apps") fit is used */
const DOCK_SIZES = [
  { item: 104, tile: 54, icon: 28, font: 13 },
  { item: 92, tile: 50, icon: 26, font: 12.5 },
  { item: 82, tile: 46, icon: 24, font: 12 },
  { item: 74, tile: 42, icon: 22, font: 11.5 },
  { item: 66, tile: 38, icon: 20, font: 11 },
];
const ROTATE_MS = 90_000;
const FADE_MS = 1700;
const CIRCLE_S = 40;
const LOCAL = 'portal.launcher.prefs';

interface Picture {
  file: string;
  depth?: string;
  url?: string;
  author?: string;
  title?: string;
}

export class Launcher {
  private readonly $ = <T extends HTMLElement = HTMLElement>(id: string) => this.root.getElementById(id) as T;
  private tiles: Tile[] = [];
  private portal: PortalApp[] = [];
  private shared: SharedApp[] = [];
  /** What the portal said last: its version and the own list, to redraw only on a change */
  private seen = '';
  private prefs: Prefs | null = null;
  /** Whether the choices are kept by the server; otherwise in this browser */
  private prefsServer = false;
  private upState = new Map<string, boolean>();
  private pics: Picture[] = [];
  private order: number[] = [];
  private pos = -1;
  private front = 0;
  private look: [number, number] = [0, 0];
  private readonly scenes = new Set<Fake3D>();
  private readonly urls = new Map<string, string>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private rotate?: ReturnType<typeof setTimeout>;
  private frameId = 0;
  private note?: HTMLElement;
  private notifications?: NotificationView;
  private messages?: MessageView;
  private inbox?: Inbox;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly offs: Array<() => void> = [];
  private alive = true;

  constructor(
    private readonly root: ShadowRoot,
    private readonly host: LauncherHost,
  ) {
    const body = document.createElement('div');
    body.className = 'launcher-body';
    body.innerHTML = BODY;
    root.append(body);
    void loadFonts((path, init) => this.host.call(path, init));
    this.notifications = new NotificationView(root, body, (path, init) => this.host.call(path, init));
    this.messages = new MessageView(root, body.querySelector<HTMLElement>('.center')!, (path, init) => this.host.call(path, init), this.notifications);
    this.inbox = new Inbox(root, body, (path, init) => this.host.call(path, init), this.notifications);
    this.wire();
    this.tick();
    void this.loadBackgrounds();
    this.frameId = requestAnimationFrame(this.frame);
    void Promise.all([this.loadPrefs(), this.loadApps()]).then(() => this.render());
    this.showUser();
    // the portal's applications anew, now and then and when the page becomes visible
    const recheck = () => {
      if (!document.hidden) void this.loadApps().then((changed) => changed && this.render());
    };
    const timer = setInterval(recheck, RECHECK_MS);
    document.addEventListener('visibilitychange', recheck);
    this.offs.push(() => clearInterval(timer), () => document.removeEventListener('visibilitychange', recheck));
  }

  /** The applications or the session changed: tiles and user anew */
  update(): void {
    void this.loadApps().then(() => this.render());
    this.showUser();
  }

  /** Whether anything changed since the last time */
  private async loadApps(): Promise<boolean> {
    try {
      const { portal, shared, version } = await this.host.apps();
      const seen = `${version ?? JSON.stringify(portal)}|${JSON.stringify(shared)}`;
      if (seen === this.seen) return false;
      this.seen = seen;
      this.portal = portal;
      this.shared = shared;
      return true;
    } catch {
      return false; // keep what there was
    }
  }

  destroy(): void {
    this.alive = false;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.rotate);
    this.timers.forEach(clearTimeout);
    this.scenes.forEach((s) => s.destroy());
    this.scenes.clear();
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.offs.forEach((off) => off());
    this.note?.remove();
    this.inbox?.destroy();
    this.messages?.destroy();
    this.notifications?.destroy();
  }

  // --- tiles ------------------------------------------------------------------------------------

  private render(check = true): void {
    if (!this.alive) return;
    this.tiles = tilesOf(this.portal, this.shared, this.prefs, location.hostname);
    const el = this.$('apps');
    const dock = dockOf(this.tiles, this.prefs);
    const shown = dock.slice(0, this.fitDock(el, dock.length));
    el.innerHTML =
      shown.map((i) => this.appHtml(this.tiles[i])).join('') +
      `<button class="app" id="alle" title="Alle Anwendungen" aria-haspopup="dialog"><span class="tile alle">${svg(GRID)}</span><span class="name">Alle Apps</span></button>`;
    if (this.$<HTMLDialogElement>('drawer').open) this.drawerView();
    if (this.$<HTMLDialogElement>('cfg').open && !this.root.getElementById('f')) this.listView();
    if (check) void this.checkLinks();
    else this.paintUp();
  }

  private appHtml(t: Tile): string {
    const href = t.view ? `/${t.view}` : t.href!;
    const target = t.view ? '' : ' target="_blank" rel="noopener"';
    return `<a class="app" href="${esc(href)}"${target} title="${esc(t.info || t.name)}" data-id="${esc(t.id)}">
      ${tileHtml(t)}<span class="name">${esc(t.name)}</span></a>`;
  }

  private fitDock(el: HTMLElement, n: number): number {
    const cs = getComputedStyle(el);
    const gap = parseFloat(cs.columnGap) || 0;
    const page = this.root.querySelector<HTMLElement>('.page')!;
    const inner = Math.min(1100, page.clientWidth - 36) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
    const fits = (sz: (typeof DOCK_SIZES)[number]) => Math.floor((inner + gap) / (sz.item + gap));
    const size = DOCK_SIZES.find((sz) => fits(sz) >= n + 1) ?? DOCK_SIZES[page.clientWidth <= 640 ? 4 : 2];
    for (const [k, v] of Object.entries(size)) el.style.setProperty('--' + k, v + 'px');
    return Math.max(0, Math.min(n, fits(size) - 1));
  }

  /** Links of the own list and of the user can be down: the server answers at all (no-cors, unreadable, but it resolves) */
  private async checkLinks(): Promise<void> {
    const links = this.tiles.filter((t) => !t.portal && t.href);
    const results = await Promise.all(
      links.map(async (t) => {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 4000);
        try {
          await fetch(t.href!, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
          return true;
        } catch {
          return false;
        } finally {
          clearTimeout(timer);
        }
      }),
    );
    links.forEach((t, i) => this.upState.set(t.id, results[i]));
    this.paintUp();
  }

  private paintUp(): void {
    this.root.querySelectorAll<HTMLElement>('.app[data-id]').forEach((el) => {
      const ok = this.upState.get(el.dataset.id!);
      const t = this.tiles.find((x) => x.id === el.dataset.id);
      if (ok === undefined || !t) return;
      el.classList.toggle('down', !ok);
      el.title = `${t.info || t.name} — ${ok ? 'erreichbar' : 'nicht erreichbar'}`;
    });
  }

  /** A click on a tile of the portal opens the view in the portal, without loading the page anew */
  private onTile = (e: Event) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.app[data-id]');
    if (!a) return;
    const t = this.tiles.find((x) => x.id === a.dataset.id);
    if (!t?.view) return;
    const me = e as MouseEvent;
    if (me.ctrlKey || me.metaKey || me.shiftKey || me.button === 1) return;
    e.preventDefault();
    this.$<HTMLDialogElement>('drawer').close();
    this.host.open(t.view);
  };

  // --- choices ----------------------------------------------------------------------------------

  private async loadPrefs(): Promise<void> {
    try {
      const r = await this.host.call('/api/prefs', { cache: 'no-store' });
      if (r.ok) {
        this.prefs = (await r.json()) as Prefs;
        this.prefsServer = true;
        return;
      }
      if (r.status === 404) {
        this.prefs = null;
        this.prefsServer = true;
        return;
      }
    } catch {
      /* then in the browser */
    }
    try {
      this.prefs = JSON.parse(localStorage.getItem(LOCAL) ?? 'null') as Prefs | null;
    } catch {
      this.prefs = null;
    }
  }

  /** Keeps the choices; on a failure the ones before stay */
  private async change(next: Prefs): Promise<boolean> {
    const before = this.prefs;
    this.prefs = next;
    this.render(false);
    try {
      const body = JSON.stringify(next);
      if (!this.prefsServer) localStorage.setItem(LOCAL, body);
      else {
        const r = await this.host.call('/api/prefs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
        if (!r.ok) throw new Error(`Speichern fehlgeschlagen (${r.status})`);
      }
      return true;
    } catch (e) {
      this.prefs = before;
      this.render(false);
      this.say((e as Error).message, true);
      return false;
    }
  }

  // --- drawer and settings ----------------------------------------------------------------------

  private drawerView(): void {
    this.$('drawer-in').innerHTML = `<header><h2>Alle Anwendungen</h2><button class="btn icon" id="drawer-zu" aria-label="Schließen">✕</button></header>
      <div class="body"><div class="grid">${this.tiles.map((t) => `<div class="cell">${this.appHtml(t)}</div>`).join('') || '<p class="hint">Keine Anwendungen.</p>'}</div></div>`;
    this.paintUp();
  }

  private listView(): void {
    const dock = new Set(dockOf(this.tiles, this.prefs).map((i) => this.tiles[i].id));
    const n = this.tiles.length;
    this.$('cfg-in').innerHTML = `<header><h2>Leiste</h2></header>
      <div class="body"><p class="hint">Mit der Nadel legst du eine Anwendung in deine Leiste unten; was dort keinen Platz hat, steht unter „Alle Apps“. Die Anwendungen kommen aus dem Portal; eigene Links kannst du dazulegen.${this.prefsServer ? '' : ' Die Auswahl gilt nur in diesem Browser.'}</p>
      <div class="rows">${
        this.tiles
          .map((t, i) => {
            const on = dock.has(t.id);
            return `<div class="row">${tileHtml(t)}
          <div class="txt"><div class="t1">${esc(t.name)}</div><div class="t2">${esc(t.view ? `Portal · /${t.view}` : t.href)}${t.info ? ' · ' + esc(t.info) : ''}</div></div>
          <div class="acts">
            <button class="btn icon pin${on ? ' on' : ''}" data-pin="${i}" aria-pressed="${on}" aria-label="${esc(t.name)} in der Leiste" title="${on ? 'Aus der Leiste nehmen' : 'In die Leiste legen'}">${svg(PIN)}</button>
            <button class="btn icon" data-up="${i}" title="nach vorn" ${i ? '' : 'disabled'}>↑</button>
            <button class="btn icon" data-down="${i}" title="nach hinten" ${i < n - 1 ? '' : 'disabled'}>↓</button>
            <button class="btn icon" data-edit="${i}" title="${t.own ? 'bearbeiten' : 'Farbe wählen'}">✎</button>
          </div>
        </div>`;
          })
          .join('') || '<div class="row"><div class="txt t2">Noch keine Anwendungen.</div></div>'
      }</div>
        <button class="btn add" data-new>＋ Link hinzufügen</button>
      </div>
      <footer><button class="btn primary" data-close>Fertig</button></footer>`;
  }

  /** A link of the user (new without index), or the colour of a tile of the portal */
  private editView(i?: number): void {
    const t = i === undefined ? undefined : this.tiles[i];
    const portal = t && !t.own;
    const link: OwnLink = t?.own ?? { id: `link:${Date.now().toString(36)}`, name: '', url: '', icon: 'app', color: COLORS[3] };
    const st = { icon: link.icon ?? 'app', color: (t?.color ?? link.color ?? COLORS[3]) as Color };
    const box = this.$('cfg-in');
    box.innerHTML = `<header><h2>${portal ? esc(t!.name) : t ? 'Link bearbeiten' : 'Neuer Link'}</h2></header>
      <form class="body" id="f" novalidate>
        <div class="preview" id="pv"></div>
        ${
          portal
            ? `<p class="hint">Name und Symbol kommen aus dem Portal; die Farbe der Kachel wählst du hier.</p>`
            : `<label class="field" id="f-name"><span>Name</span><input name="name" value="${esc(link.name)}" maxlength="30" required autocomplete="off"></label>
        <label class="field" id="f-addr"><span>Adresse</span><input name="addr" value="${esc(link.url)}" placeholder="https://nas.local:5000" autocomplete="off" autocapitalize="off" spellcheck="false">
          <small>Öffnet sich in einem neuen Tab.</small></label>
        <label class="field"><span>Beschreibung (optional)</span><input name="info" value="${esc(link.info)}" maxlength="80" autocomplete="off"></label>
        <div class="field"><span>Symbol</span><div class="picks" id="icons">${Object.keys(ICONS)
          .map((k) => `<button type="button" data-icon="${k}" title="${k}">${svg(ICONS[k])}</button>`)
          .join('')}</div></div>`
        }
        <div class="field"><span>Farbe</span><div class="picks" id="colors">${COLORS.map(
          (c, n) => `<button type="button" data-color="${n}" style="background:linear-gradient(145deg,${c[0]},${c[1]})"></button>`,
        ).join('')}</div></div>
      </form>
      <footer>
        ${t?.own ? '<button class="btn danger" data-del style="margin-right:auto">Löschen</button>' : ''}
        <button class="btn" data-back>Abbrechen</button>
        <button class="btn primary" data-save>Speichern</button>
      </footer>`;
    const f = box.querySelector<HTMLFormElement>('#f')!;
    const input = (name: string) => f.elements.namedItem(name) as HTMLInputElement | null;
    const draw = () => {
      box.querySelectorAll<HTMLElement>('[data-icon]').forEach((b) => b.classList.toggle('on', b.dataset.icon === st.icon));
      box.querySelectorAll<HTMLElement>('[data-color]').forEach((b) => b.classList.toggle('on', COLORS[Number(b.dataset.color)].join() === st.color.join()));
      const preview = portal ? { ...t!, color: st.color } : { name: input('name')!.value.trim() || 'Name', glyph: ICONS[st.icon] ?? ICONS.app, color: st.color };
      box.querySelector('#pv')!.innerHTML = `<span class="app">${tileHtml(preview)}<span class="name">${esc(preview.name)}</span></span>`;
    };
    draw();
    f.addEventListener('input', draw);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      box.querySelector<HTMLElement>('[data-save]')!.click();
    });
    box.querySelector('#icons')?.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-icon]');
      if (b) {
        st.icon = b.dataset.icon!;
        draw();
      }
    });
    box.querySelector('#colors')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-color]');
      if (b) {
        st.color = COLORS[Number(b.dataset.color)];
        draw();
      }
    });
    const error = (id: string, msg: string) => {
      const el = box.querySelector<HTMLElement>(id)!;
      el.classList.add('err');
      el.querySelector('.msg')?.remove();
      el.insertAdjacentHTML('beforeend', `<div class="msg">${esc(msg)}</div>`);
      el.querySelector('input')!.focus();
    };
    box.querySelector<HTMLElement>('[data-save]')!.onclick = async () => {
      box.querySelectorAll('.field.err').forEach((x) => {
        x.classList.remove('err');
        x.querySelector('.msg')?.remove();
      });
      if (portal) {
        if (await this.change(setColor(this.prefs, t!.id, st.color))) this.listView();
        return;
      }
      const name = input('name')!.value.trim();
      const url = parseAddress(input('addr')!.value);
      if (!name) return error('#f-name', 'Bitte einen Namen angeben');
      if (!url) return error('#f-addr', 'Bitte eine Adresse angeben, z. B. https://nas.local:5000');
      const next: OwnLink = { id: link.id, name, url, icon: st.icon, color: st.color };
      const info = input('info')!.value.trim();
      if (info) next.info = info;
      if (await this.change(saveLink(this.prefs, next))) {
        this.say(`„${name}“ gespeichert`);
        this.listView();
      }
    };
    box.querySelector<HTMLElement>('[data-back]')!.onclick = () => this.listView();
    const del = box.querySelector<HTMLElement>('[data-del]');
    if (del)
      del.onclick = async () => {
        if (!confirm(`„${link.name}“ entfernen?`)) return;
        if (await this.change(removeLink(this.prefs, link.id))) {
          this.say(`„${link.name}“ entfernt`);
          this.listView();
        }
      };
    if (!t) input('name')?.focus();
  }

  private onSettings = async (e: Event) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const { dataset } = b;
    if ('close' in dataset) this.$<HTMLDialogElement>('cfg').close();
    else if ('new' in dataset) this.editView();
    else if (dataset.edit) this.editView(Number(dataset.edit));
    else if (dataset.pin) {
      const i = Number(dataset.pin);
      await this.change(togglePin(this.tiles, this.prefs, this.tiles[i].id));
      this.listView();
      this.root.querySelector<HTMLElement>(`[data-pin="${i}"]`)?.focus();
    } else if (dataset.up || dataset.down) {
      const i = Number(dataset.up ?? dataset.down);
      if (await this.change(move(this.tiles, this.prefs, i, dataset.up ? -1 : 1))) this.listView();
    }
  };

  private say(text: string, err = false): void {
    this.note?.remove();
    const note = document.createElement('div');
    note.className = 'note' + (err ? ' err' : '');
    note.textContent = text;
    this.root.querySelector('.launcher-body')!.append(note);
    this.note = note;
    this.later(() => note.remove(), 3000);
  }

  // --- the user ---------------------------------------------------------------------------------

  private showUser(): void {
    const me = this.host.user();
    this.$('ich').hidden = !me;
    if (!me) return;
    this.$('ichAva').textContent = initials(me.name);
    this.$('ichName').textContent = me.name;
    this.$('ichVoll').textContent = me.name;
    this.$('ichInfo').textContent = me.email ?? '';
    this.$('ichKonto').hidden = !this.host.account;
    this.$('ichAus').hidden = !this.host.logout;
    this.$('ichBtn').title = `Angemeldet als ${me.name}`;
  }

  // --- wiring -----------------------------------------------------------------------------------

  private on(target: EventTarget, type: string, listener: (e: Event) => void): void {
    target.addEventListener(type, listener);
    this.offs.push(() => target.removeEventListener(type, listener));
  }

  private later(fn: () => void, ms: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
  }

  private wire(): void {
    const drawer = this.$<HTMLDialogElement>('drawer');
    const cfg = this.$<HTMLDialogElement>('cfg');
    const menu = this.$('ichMenu');
    const btn = this.$('ichBtn');
    const closeMenu = () => {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    };
    this.on(this.$('apps'), 'click', (e) => {
      if ((e.target as HTMLElement).closest('#alle')) {
        this.drawerView();
        drawer.showModal();
      } else this.onTile(e);
    });
    this.on(drawer, 'click', (e) => {
      if (e.target === drawer || (e.target as HTMLElement).closest('#drawer-zu')) drawer.close();
      else this.onTile(e);
    });
    this.on(this.$('cfg-in'), 'click', (e) => void this.onSettings(e));
    this.on(cfg, 'click', (e) => {
      if (e.target === cfg) cfg.close();
    });
    this.on(this.$('settings'), 'click', async () => {
      await this.loadPrefs();
      this.render(false);
      this.listView();
      cfg.showModal();
    });
    this.on(this.$('next'), 'click', () => void this.next());
    this.on(btn, 'click', (e) => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      btn.setAttribute('aria-expanded', String(!menu.hidden));
      if (!menu.hidden) menu.querySelector<HTMLElement>('a:not([hidden])')?.focus();
    });
    this.on(this.$('ichKonto'), 'click', (e) => {
      e.preventDefault();
      closeMenu();
      this.host.account?.();
    });
    this.on(this.$('ichAus'), 'click', (e) => {
      e.preventDefault();
      closeMenu();
      this.host.logout?.();
    });
    this.on(this.root, 'click', (e) => {
      if (!menu.contains(e.target as Node)) closeMenu();
    });
    this.on(this.root, 'keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape' && !menu.hidden) {
        closeMenu();
        btn.focus();
      }
    });
    let fitTimer: ReturnType<typeof setTimeout> | undefined;
    this.on(window, 'resize', () => {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => this.render(false), 120);
      this.scenes.forEach((s) => s.resize());
    });
    this.on(document, 'visibilitychange', () => {
      if (!document.hidden) void this.checkLinks();
    });
    const poll = setInterval(() => void this.checkLinks(), 60_000);
    this.offs.push(() => clearInterval(poll));
  }

  // --- clock ------------------------------------------------------------------------------------

  private readonly fmtDate = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  private tick = () => {
    if (!this.alive) return;
    const d = new Date();
    const h = d.getHours();
    this.$('clock').innerHTML = `${String(h).padStart(2, '0')}<span class="colon">:</span>${String(d.getMinutes()).padStart(2, '0')}`;
    this.$('date').textContent = this.fmtDate.format(d);
    this.$('greet').textContent = greeting(h);
    this.later(this.tick, 1000 - d.getMilliseconds() + 5);
  };

  // --- pictures ---------------------------------------------------------------------------------

  private frame = (now: number) => {
    const a = (now / 1000 / CIRCLE_S) * 2 * Math.PI;
    this.look = [Math.cos(a) * 0.65, Math.sin(a) * 0.45];
    this.scenes.forEach((s) => s.draw(this.look[0], this.look[1]));
    if (this.alive) this.frameId = requestAnimationFrame(this.frame);
  };

  /** A picture of the server: fetched with the token (the route wants it), shown from a blob */
  private async picture(path: string): Promise<string> {
    const known = this.urls.get(path);
    if (known) return known;
    const r = await this.host.call('/' + path.replace(/^\/+/, ''));
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    const url = URL.createObjectURL(await r.blob());
    this.urls.set(path, url);
    // keep a few: the one shown, the one before, the next
    if (this.urls.size > 6) {
      const [oldest, blob] = this.urls.entries().next().value as [string, string];
      URL.revokeObjectURL(blob);
      this.urls.delete(oldest);
    }
    return url;
  }

  private image(path: string): Promise<HTMLImageElement> {
    return this.picture(path).then(
      (src) =>
        new Promise((ok, fail) => {
          const img = new Image();
          img.onload = () => ok(img);
          img.onerror = fail;
          img.src = src;
        }),
    );
  }

  private clear(el: HTMLElement & { _fx?: Fake3D | null }): void {
    if (el._fx) {
      this.scenes.delete(el._fx);
      el._fx.destroy();
      el._fx = null;
    }
    el.innerHTML = '';
    el.style.backgroundImage = '';
    el.classList.remove('fx');
  }

  private async show(p: Picture): Promise<void> {
    const back = 1 - this.front;
    const el = this.$(`bg${back}`) as HTMLElement & { _fx?: Fake3D | null };
    const old = this.$(`bg${this.front}`) as HTMLElement & { _fx?: Fake3D | null };
    this.clear(el);
    const flat = async () => {
      const src = await this.picture(p.file).catch(() => '');
      if (src) el.style.backgroundImage = `url("${src}")`;
    };
    if (p.depth && !this.still) {
      try {
        const [img, depth] = await Promise.all([this.image(p.file), this.image(p.depth)]);
        const c = document.createElement('canvas');
        el.classList.add('fx');
        el.append(c);
        const f = new Fake3D(c, img, depth);
        el._fx = f;
        this.scenes.add(f);
        f.draw(this.look[0], this.look[1]);
      } catch {
        this.clear(el);
        await flat();
      }
    } else await flat();
    if (!this.alive) return;
    el.classList.add('on');
    old.classList.remove('on');
    this.front = back;
    this.later(() => {
      if (!old.classList.contains('on')) this.clear(old);
    }, FADE_MS + 100);
    const credit = this.$<HTMLAnchorElement>('credit');
    if (p.url) {
      credit.innerHTML = `${CAMERA}Foto: ${esc(p.author)} · Unsplash`;
      credit.href = p.url;
    } else {
      credit.innerHTML = `${CAMERA}${esc(p.title || '')}`;
      credit.removeAttribute('href');
    }
    credit.hidden = !p.url && !p.title;
    const n = this.pics[this.order[(this.pos + 1) % this.order.length]];
    if (n) for (const f of [n.file, n.depth].filter(Boolean) as string[]) void this.picture(f).catch(() => {});
  }

  private async next(): Promise<void> {
    if (!this.pics.length) return;
    clearTimeout(this.rotate);
    this.pos = (this.pos + 1) % this.order.length;
    if (this.pos === 0) shuffle(this.order);
    const mine = this.pos;
    await this.show(this.pics[this.order[this.pos]]);
    if (mine === this.pos && this.alive) this.rotate = setTimeout(() => void this.next(), ROTATE_MS);
  }

  private async loadBackgrounds(): Promise<void> {
    try {
      const r = await this.host.call('/backgrounds.json');
      if (!r.ok) return;
      this.pics = (await r.json()) as Picture[];
      this.order = shuffle(this.pics.map((_, i) => i));
      this.pos = -1;
      await this.next();
    } catch {
      /* without pictures: the dark ground */
    }
  }
}

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
