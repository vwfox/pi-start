/**
 * The launcher as a module of the portal (maho7791/portal): a view that shows the start page of
 * pi-start with the portal's applications as tiles.
 *
 * - The tiles are the same the page of its own shows (html/portal-apps.js): the portal's
 *   applications the signed-in user may open, as the portal's session endpoint names them, then the
 *   launcher's own list (config/apps.json), then the links the user added. A tile of the portal
 *   opens its page in the portal, or in a new tab where the operator chose that.
 * - What the user chose (bar, order, colours, links) and the pictures come from the launcher's
 *   server, through the route the app store gives the package (portal.route `app`): with the token
 *   of the portal's session, never with a cookie.
 * - The page lives in a shadow root: its styles stay inside, the portal's outside.
 *
 * Registered in `activate` rather than with decorators: the module needs no build plugin of the
 * portal, only the manifest beside it.
 */
import { defineComponent, h, onBeforeUnmount, onMounted, ref } from 'vue';
import { portalState } from '../../html/portal-apps.js';
import type { SharedApp } from './apps';
import { Launcher, type LauncherHost } from './launcher';
import { shadowCss } from './shadow';

/** Filled in at build time: the styles of html/index.html */
declare const __LAUNCHER_CSS__: string;

/** This module's id, as the loader names it */
export const MODULE = 'view.launcher';
/** The route of the package (portal.route `app`); the server is below it */
export const ROUTE = '/api/launcher/app';

interface SessionUser {
  name: string;
  email?: string;
}

interface Session {
  user(): SessionUser | null;
  has(...roles: string[]): boolean;
  token(): Promise<string | null>;
  logout(): void;
  changePassword?(): void;
  editProfile?(): void;
  onChange(listener: () => void): () => void;
}

interface ServiceReference {
  key: string;
  providedBy?: string;
  properties: Record<string, unknown>;
}

interface Services {
  get<T>(id: string): T | undefined;
  getServiceReferences(id: string): ServiceReference[];
  resolveReference<T>(reference: ServiceReference): T | undefined;
  register(id: string, service: unknown, options?: { properties?: Record<string, unknown> }): { unregister(): boolean };
}

interface ModuleContext {
  services: Services;
}

interface ViewService {
  title: string;
  label?: string;
  icon?: string;
  link?: string;
}

const ICON = `
  <path d="M3.5 11L12 4l8.5 7"/>
  <path d="M5.5 9.5V20h5v-5.5h3V20h5V9.5"/>`;

let context: ModuleContext | undefined;
let registration: { unregister(): boolean } | undefined;
let unsubscribe: (() => void) | undefined;
const shown = new Set<Launcher>();

const session = () => context?.services.get<Session>('portal.session');

/** Opens a view of the portal the way the shell's router does, without loading the page anew */
function openView(view: string): void {
  const current = history.state as { current?: string; position?: number } | null;
  const to = `/${view}`;
  const state = { back: current?.current ?? location.pathname, current: to, forward: null, position: (current?.position ?? 0) + 1, replaced: false, scroll: null };
  history.pushState(state, '', to);
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}

const host: LauncherHost = {
  async apps() {
    const token = await session()?.token();
    const [state, shared] = await Promise.all([
      portalState(token),
      host
        .call('/config/apps.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : []))
        .then((list: unknown) => (Array.isArray(list) ? (list as SharedApp[]) : []))
        .catch(() => [] as SharedApp[]),
    ]);
    return { portal: state.apps, shared, version: state.version };
  },
  open: openView,
  user() {
    const u = session()?.user();
    return u ? { name: u.name, email: u.email } : null;
  },
  get account() {
    const s = session();
    const f = s?.editProfile ?? s?.changePassword;
    return f ? () => f.call(s) : undefined;
  },
  get logout() {
    const s = session();
    return s ? () => s.logout() : undefined;
  },
  async call(path, init = {}) {
    const token = await session()?.token();
    const headers = new Headers(init.headers);
    if (token) headers.set('authorization', `Bearer ${token}`);
    return fetch(`${ROUTE}${path}`, { ...init, headers });
  },
};

/** Several changes at once (modules loading) are one refresh */
let pending: ReturnType<typeof setTimeout> | undefined;
function refresh(): void {
  clearTimeout(pending);
  pending = setTimeout(() => shown.forEach((l) => l.update()), 300);
}

/** The app store says applications or their routes changed */
const MODULES_CHANGED = 'portal:modules-changed';

function watchSession(): void {
  unsubscribe?.();
  unsubscribe = session()?.onChange(refresh);
}

export function activate(ctx: ModuleContext): void {
  context = ctx;
  watchSession();
  window.addEventListener(MODULES_CHANGED, refresh);

  const LauncherPage = defineComponent({
    name: 'LauncherPage',
    setup() {
      const el = ref<HTMLElement | null>(null);
      let launcher: Launcher | undefined;
      onMounted(() => {
        const root = el.value!.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = shadowCss(__LAUNCHER_CSS__);
        root.append(style);
        launcher = new Launcher(root, host);
        shown.add(launcher);
      });
      onBeforeUnmount(() => {
        if (launcher) {
          shown.delete(launcher);
          launcher.destroy();
        }
      });
      return () => h('div', { ref: el, class: 'launcher-host', style: 'height:100%' });
    },
  });

  registration = ctx.services.register(
    'portal.view',
    { title: 'Launcher', label: 'Launcher', icon: ICON, wide: true, fill: true, component: LauncherPage },
    { properties: { view: 'launcher', order: 41, menu: true, settings: false, roles: ['launcher-user', 'portal-admin'] } },
  );
}

export function deactivate(): void {
  window.removeEventListener(MODULES_CHANGED, refresh);
  clearTimeout(pending);
  registration?.unregister();
  registration = undefined;
  unsubscribe?.();
  unsubscribe = undefined;
  context = undefined;
}

/** A view or the session came or went: the tiles and the user anew */
export function onServiceBound(_ctx: ModuleContext, serviceId: string): void {
  if (serviceId === 'portal.session') watchSession();
  refresh();
}

export function onServiceUnbound(_ctx: ModuleContext, serviceId: string): void {
  if (serviceId === 'portal.session') watchSession();
  refresh();
}
