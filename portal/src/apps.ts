/**
 * What the launcher shows, as plain functions: the tiles from the portal's menu and the user's own
 * links, in the user's order, and which of them lie in the bar.
 */
import { COLORS, ICONS, type Color } from './icons';
import { PORTAL_ICONS } from '../../html/portal-apps.js';

/** An application of the portal (portal-apps.js, the same list the page of its own shows) */
export type { PortalApp } from '../../html/portal-apps.js';
import type { PortalApp } from '../../html/portal-apps.js';

/**
 * An application of the launcher's own list (config/apps.json, kept by the page's settings): a URL,
 * or a port and path on the host the page was opened with.
 */
export interface SharedApp {
  name: string;
  url?: string;
  port?: number;
  path?: string;
  icon?: string;
  color?: Color;
  info?: string;
}

/** Where an application of the own list is, on the given host */
export function sharedHref(a: SharedApp, host: string): string {
  return a.url || `http://${host}${a.port && a.port !== 80 ? ':' + a.port : ''}${a.path || '/'}`;
}

/** Its id, as the page of its own keeps it: independent of the host name */
export const sharedId = (a: SharedApp) => `shared:${a.url || `${a.port ?? 80}${a.path || ''}`}`;

/** An address of the user's own, besides the portal's views */
export interface OwnLink {
  id: string;
  name: string;
  url: string;
  info?: string;
  /** A key of ICONS */
  icon?: string;
  color?: Color;
}

/** What a user chose; kept by the launcher's server, or in the browser without one */
export interface Prefs {
  /** Ids of the tiles in the bar, in its order; absent: all */
  dock?: string[];
  /** Ids in the order of the list; tiles not named come after, in the portal's order */
  order?: string[];
  links?: OwnLink[];
  /** A colour per tile id, where the user chose one */
  colors?: Record<string, Color>;
}

export interface Tile {
  id: string;
  name: string;
  info?: string;
  /** SVG markup */
  glyph: string;
  color: Color;
  /** A view of the portal, opened in it */
  view?: string;
  /** An address, opened in a new tab */
  href?: string;
  /** From the portal: neither checked for reachability nor edited here */
  portal?: boolean;
  /** A link of the user, which they may edit */
  own?: OwnLink;
}

/** A colour that stays the same for the same id, from the palette without its grey */
export function colorOf(id: string): Color {
  let hash = 0;
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  const palette = COLORS.slice(0, -1);
  return palette[Math.abs(hash) % palette.length];
}

/** A glyph by name, from the start page's set or the portal's */
export const glyphOf = (name?: string) => ICONS[name ?? 'app'] ?? PORTAL_ICONS[name ?? ''] ?? ICONS.app;

/**
 * The tiles, as the page of its own shows them: the portal's applications, the launcher's own list
 * (config/apps.json), then the user's links – sorted by the user's order.
 */
export function tilesOf(portal: PortalApp[], shared: SharedApp[], prefs: Prefs | null, host = 'localhost'): Tile[] {
  const colors = prefs?.colors ?? {};
  const fromPortal: Tile[] = portal.map((p) => ({
    id: p.id,
    name: p.name,
    glyph: glyphOf(p.icon),
    color: colors[p.id] ?? (p.color as Color),
    portal: true,
    ...(p.view ? { view: p.view } : { href: p.href }),
  }));
  const fromShared: Tile[] = shared.map((a) => {
    const id = sharedId(a);
    return { id, name: a.name, info: a.info, glyph: glyphOf(a.icon), color: colors[id] ?? a.color ?? COLORS[COLORS.length - 1], href: sharedHref(a, host) };
  });
  const fromLinks: Tile[] = (prefs?.links ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    info: l.info,
    glyph: glyphOf(l.icon),
    color: l.color ?? colors[l.id] ?? colorOf(l.id),
    href: l.url,
    own: l,
  }));
  const fromViews = [...fromPortal, ...fromShared];
  const all = [...fromViews, ...fromLinks];
  const order = prefs?.order ?? [];
  const rank = (t: Tile) => {
    const i = order.indexOf(t.id);
    return i < 0 ? order.length + all.indexOf(t) : i;
  };
  return all.sort((a, b) => rank(a) - rank(b));
}

/** Indices of the tiles in the bar, in its order: the chosen ones that still exist, or all */
export function dockOf(tiles: Tile[], prefs: Prefs | null): number[] {
  if (!prefs?.dock) return tiles.map((_, i) => i);
  return prefs.dock.map((id) => tiles.findIndex((t) => t.id === id)).filter((i) => i >= 0);
}

/** Puts a tile into the bar, at its end, or takes it out */
export function togglePin(tiles: Tile[], prefs: Prefs | null, id: string): Prefs {
  const current = dockOf(tiles, prefs).map((i) => tiles[i].id);
  const dock = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  return { ...(prefs ?? {}), dock };
}

/** Moves a tile one place in the list (and in the bar, if both lie there) */
export function move(tiles: Tile[], prefs: Prefs | null, index: number, by: -1 | 1): Prefs {
  const target = index + by;
  if (target < 0 || target >= tiles.length) return prefs ?? {};
  const ids = tiles.map((t) => t.id);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  const next: Prefs = { ...(prefs ?? {}), order: ids };
  if (prefs?.dock) {
    const dock = [...prefs.dock];
    const a = dock.indexOf(tiles[index].id);
    const b = dock.indexOf(tiles[target].id);
    if (a >= 0 && b >= 0) [dock[a], dock[b]] = [dock[b], dock[a]];
    next.dock = dock;
  }
  return next;
}

/** Adds or replaces a link of the user; a new one is also put into the bar if the user chose one */
export function saveLink(prefs: Prefs | null, link: OwnLink): Prefs {
  const links = [...(prefs?.links ?? [])];
  const at = links.findIndex((l) => l.id === link.id);
  const next: Prefs = { ...(prefs ?? {}) };
  if (at >= 0) links[at] = link;
  else {
    links.push(link);
    if (prefs?.dock) next.dock = [...prefs.dock, link.id];
  }
  next.links = links;
  return next;
}

export function removeLink(prefs: Prefs | null, id: string): Prefs {
  const next: Prefs = { ...(prefs ?? {}), links: (prefs?.links ?? []).filter((l) => l.id !== id) };
  if (prefs?.dock) next.dock = prefs.dock.filter((d) => d !== id);
  if (prefs?.order) next.order = prefs.order.filter((d) => d !== id);
  if (prefs?.colors?.[id]) {
    const { [id]: _, ...colors } = prefs.colors;
    next.colors = colors;
  }
  return next;
}

/** A colour for a tile of the portal, chosen by the user */
export function setColor(prefs: Prefs | null, id: string, color: Color): Prefs {
  return { ...(prefs ?? {}), colors: { ...(prefs?.colors ?? {}), [id]: color } };
}

/**
 * An address as typed: a full URL, or a host with or without path (http:// is added). Answers
 * undefined for what is none.
 */
export function parseAddress(text: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return u.hostname ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** The greeting at this hour */
export function greeting(hour: number): string {
  return hour < 5 ? 'Gute Nacht' : hour < 11 ? 'Guten Morgen' : hour < 14 ? 'Mahlzeit' : hour < 18 ? 'Guten Tag' : hour < 22 ? 'Guten Abend' : 'Gute Nacht';
}

/** Initials of a name, for the round symbol of the user */
export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}
