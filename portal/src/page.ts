/**
 * The launcher on a page of its own: what the route shows (in a tab of its own, or in the portal's
 * frame) is the same launcher as the module inside the portal, with the inbox, the notifications
 * and the alarms — not a second page of its own. Only the host differs: the sign-in is the page's
 * own (signin.ts), a tile of the portal opens the portal at that view.
 *
 * The server hands this page out at the route's root (LAUNCHER_PAGE); html/index.html stays the
 * start page on the Pi without the portal.
 */
import { portalState } from '../../html/portal-apps.js';
import type { SharedApp } from './apps';
import { Launcher, type LauncherHost } from './launcher';
import { shadowCss } from './shadow';
import { IDENTITY_CONFIG, identityOf, routeOf, SignIn } from './signin';

/** Filled in at build time: the styles of html/index.html */
declare const __LAUNCHER_CSS__: string;

/** On a page of its own the launcher fills the window */
const PAGE_CSS = `
:host { height: 100%; min-height: 0; }
`;

function fail(message: string): void {
  const p = document.createElement('p');
  p.className = 'failed';
  p.textContent = message;
  document.body.replaceChildren(p);
}

async function main(): Promise<void> {
  const route = routeOf(location.pathname);
  const config = await fetch(IDENTITY_CONFIG, { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : ''), () => '');
  const identity = identityOf(config);
  if (!identity) return fail('Der Launcher findet die Anmeldung des Portals nicht.');

  const signIn = new SignIn(identity, `${location.origin}${route}/`);
  try {
    await signIn.start();
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }

  const host: LauncherHost = {
    async apps() {
      const token = await signIn.token();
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
    open(view) {
      location.assign(`/${view}`);
    },
    user: () => signIn.user(),
    account: () => signIn.account(),
    logout: () => signIn.logout(),
    async call(path, init = {}) {
      const token = await signIn.token();
      const headers = new Headers(init.headers);
      if (token) headers.set('authorization', `Bearer ${token}`);
      return fetch(`${route}${path}`, { ...init, headers });
    },
  };

  const el = document.getElementById('launcher')!;
  const root = el.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = shadowCss(__LAUNCHER_CSS__) + PAGE_CSS;
  root.append(style);
  const launcher = new Launcher(root, host);
  signIn.addEventListener('change', () => launcher.update());
}

void main();
