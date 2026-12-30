// The applications of the portal (maho7791/portal) for the start page – the same list in both of
// its forms: the page of its own (this directory, opened through the portal's route) and the
// launcher module inside the portal (portal/src). Both ask the portal which
// applications the signed-in user may open:
//
// - shortcuts: applications with a route, as the operator put them into the menu – opened in the
//   portal (/go/<id>) or in a new tab (the route's page, or /go/<id> for one shown by a module);
// - modules: pages of applications without a route – opened in the portal (/module/<module>).
//
// Both have a token and ask the portal's DDSR service PortalApps (/api/apps/portalapps), which
// answers the same as the session endpoint; that endpoint (POST with the token) is the fallback
// where the portal has no PortalApps. Both answers carry a version that changes
// whenever the applications may have changed: the page asks again now and then and redraws only on
// a difference.
// Plain JavaScript without imports, so the page can load it as it is.

export const SESSION = '/api/gateway/session';
/** The operation apps() of the DDSR service PortalApps */
export const SERVICE = '/api/apps/portalapps/apps';
/** How often a page asks again, besides when it becomes visible */
export const RECHECK_MS = 60_000;

/** Icons the portal knows by name that the start page's own set does not have (white line glyphs). */
export const PORTAL_ICONS = {
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.6 2.6L16 9.5"/>',
  note: '<path d="M6 3.75h8.5L19 8.25V20.25H6z"/><path d="M14.5 3.75v4.5H19M9 12.5h6M9 16h6"/>',
  notes: '<path d="M6 3.75h8.5L19 8.25V20.25H6z"/><path d="M14.5 3.75v4.5H19M9 12.5h6M9 16h6"/>',
  chat: '<path d="M4 5.75h16v10.5H10l-4.5 3.5v-3.5H4z"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  device: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M9 20h6M12 16v4"/>',
  tool: '<path d="M14.5 4.5a4 4 0 0 0-4.9 5.2L4 15.3V20h4.7l5.6-5.6a4 4 0 0 0 5.2-4.9l-2.6 2.6-2.8-.6-.6-2.8z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/><circle cx="12" cy="17" r=".6"/>',
};

/** The colours of the tiles, from the start page's palette, by a hash of the id (no grey). */
const PALETTE = [
  ['#34d399', '#059669'], ['#2dd4bf', '#0d9488'], ['#22d3ee', '#0891b2'], ['#60a5fa', '#2563eb'], ['#818cf8', '#4f46e5'],
  ['#a78bfa', '#7c3aed'], ['#f472b6', '#db2777'], ['#fb7185', '#e11d48'], ['#fb923c', '#ea580c'], ['#facc15', '#ca8a04'],
  ['#a3e635', '#65a30d'],
];
export function colorOf(id) {
  let hash = 0;
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

/**
 * The applications in the answer of the session endpoint, as tiles:
 * { id, name, icon, color, portal: true, view?, href }. `view` is the portal's path to open in the
 * portal; `href` where the tile leads as a link (a new tab when `tab`).
 */
export function toPortalApps(answer) {
  const apps = [];
  for (const s of answer?.shortcuts ?? []) {
    if (!s || typeof s.id !== 'string') continue;
    const id = `portal:${s.id}`;
    const tab = s.display === 'tab';
    apps.push({
      id, name: s.label || s.id, icon: s.icon || 'app', color: colorOf(id), portal: true, tab,
      view: tab ? undefined : `go/${s.id}`,
      href: tab && !s.module && s.path ? `${s.path}/` : `/go/${s.id}`,
    });
  }
  for (const m of answer?.modules ?? []) {
    if (!m || typeof m.module !== 'string') continue;
    const id = `portal:${m.id}:${m.module}`;
    apps.push({ id, name: m.label || m.id, icon: m.icon || 'app', color: colorOf(id), portal: true, tab: false, view: `module/${m.module}`, href: `/module/${m.module}` });
  }
  return apps;
}

/**
 * The answer of PortalApps (XMI: <app:AppMenu version="…"><entries id label icon path display module/>)
 * in the shape of the session endpoint's: an entry with a module and no path is a page.
 */
export function fromMenu(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.getElementsByTagName('parsererror').length) return null;
  const answer = { shortcuts: [], modules: [], version: root.getAttribute('version') || '' };
  for (const e of Array.from(root.getElementsByTagName('entries'))) {
    const entry = {
      id: e.getAttribute('id'), label: e.getAttribute('label'), icon: e.getAttribute('icon'),
      path: e.getAttribute('path'), display: e.getAttribute('display') || 'portal', module: e.getAttribute('module') || undefined,
    };
    (entry.module && !entry.path ? answer.modules : answer.shortcuts).push(entry);
  }
  return answer;
}

/**
 * Asks the portal: with a token its DDSR service, else (or if that fails) the session endpoint with
 * the cookie. Answers { apps, version }; no answer (not signed in, no portal) is no applications.
 */
export async function portalState(token) {
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  if (token) {
    try {
      const r = await fetch(SERVICE, { method: 'POST', headers: { ...headers, accept: 'application/xml' }, cache: 'no-store' });
      const answer = r.ok ? fromMenu(await r.text()) : null;
      if (answer) return { apps: toPortalApps(answer), version: answer.version };
    } catch { /* the session endpoint then */ }
  }
  try {
    // the session endpoint takes a token by POST only (and gives the route's cookie anew with it)
    const r = await fetch(SESSION, { method: 'POST', headers, credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) return { apps: [], version: '' };
    const answer = await r.json();
    return { apps: toPortalApps(answer), version: answer.version || versionOf(answer), user: answer.user || undefined };
  } catch {
    return { apps: [], version: '' };
  }
}

/** Without a version of its own: the entries themselves, so that a change is seen */
export function versionOf(answer) {
  return JSON.stringify([answer?.shortcuts ?? [], answer?.modules ?? []]);
}

/** Who is signed in at the portal ({ user, name, email }), or null */
export async function portalUser() {
  try {
    const r = await fetch(SESSION, { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) return null;
    const answer = await r.json();
    return answer && answer.user && answer.user.user ? answer.user : null;
  } catch {
    return null;
  }
}

/** The applications only */
export async function portalApps(token) {
  return (await portalState(token)).apps;
}
