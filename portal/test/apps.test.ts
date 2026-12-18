import { describe, expect, it } from 'vitest';
import { colorOf, dockOf, move, parseAddress, removeLink, saveLink, setColor, tilesOf, togglePin, type Prefs, type SharedApp } from '../src/apps';
import { ICONS } from '../src/icons';
import { PORTAL_ICONS, toPortalApps } from '../../html/portal-apps.js';

const portal = toPortalApps({
  shortcuts: [
    { id: 'habits-app', label: 'Habits', icon: 'check', path: '/api/habits/app', display: 'tab' },
    { id: 'flow-app', label: 'Flow', icon: 'app', path: '/api/flow/app', display: 'portal', module: 'view.flow' },
  ],
  modules: [{ id: 'demo', label: 'Notizen', icon: 'notes', path: null, display: 'portal', module: 'view.notes' }],
});
const shared: SharedApp[] = [{ name: 'Kalender', port: 8097, icon: 'calendar', color: ['#fb923c', '#ea580c'] }];

describe('the applications of the portal', () => {
  it("open in the portal, or the route's page in a new tab where the operator chose a tab", () => {
    expect(portal.map((p) => [p.id, p.view, p.href, p.tab])).toEqual([
      ['portal:habits-app', undefined, '/api/habits/app/', true],
      ['portal:flow-app', 'go/flow-app', '/go/flow-app', false],
      ['portal:demo:view.notes', 'module/view.notes', '/module/view.notes', false],
    ]);
  });

  it('a shortcut shown by a module opens the portal with it, also in a new tab', () => {
    const [tab] = toPortalApps({ shortcuts: [{ id: 'x', label: 'X', path: '/api/x/app', display: 'tab', module: 'view.x' }] });
    expect(tab.href).toBe('/go/x');
  });

  it('nothing usable is no application', () => {
    expect(toPortalApps(null)).toEqual([]);
    expect(toPortalApps({ shortcuts: [{}], modules: [{ id: 'x' }] })).toEqual([]);
  });
});

describe('the tiles', () => {
  it("are the portal's applications, then the own list, then the user's links", () => {
    const prefs: Prefs = { links: [{ id: 'link:nas', name: 'NAS', url: 'http://nas.local:5000/' }] };
    const tiles = tilesOf(portal, shared, prefs, 'pi4');
    expect(tiles.map((t) => t.id)).toEqual(['portal:habits-app', 'portal:flow-app', 'portal:demo:view.notes', 'shared:8097', 'link:nas']);
    expect(tiles[0]).toMatchObject({ name: 'Habits', href: '/api/habits/app/', portal: true });
    expect(tiles[1]).toMatchObject({ view: 'go/flow-app' });
    expect(tiles[3]).toMatchObject({ name: 'Kalender', href: 'http://pi4:8097/', color: ['#fb923c', '#ea580c'] });
    expect(tiles[4]).toMatchObject({ href: 'http://nas.local:5000/', own: { id: 'link:nas' } });
  });

  it("draw the same glyph as the page of its own: its set first, the portal's names besides", () => {
    const tiles = tilesOf(portal, shared, null);
    expect(tiles[0].glyph).toBe(PORTAL_ICONS.check);
    expect(tiles[2].glyph).toBe(PORTAL_ICONS.notes);
    expect(tiles[3].glyph).toBe(ICONS.calendar);
  });

  it('follow the order the user chose; new ones come after', () => {
    const tiles = tilesOf(portal, shared, { order: ['shared:8097', 'portal:flow-app'] });
    expect(tiles.map((t) => t.id).slice(0, 3)).toEqual(['shared:8097', 'portal:flow-app', 'portal:habits-app']);
  });

  it('keep a colour per id, or the one the user chose', () => {
    expect(colorOf('portal:x')).toEqual(colorOf('portal:x'));
    const tiles = tilesOf(portal, shared, setColor(null, 'portal:flow-app', ['#000', '#111']));
    expect(tiles[1].color).toEqual(['#000', '#111']);
  });
});

describe('the bar', () => {
  const tiles = tilesOf(portal, [], null);

  it('holds all tiles until the user chose', () => {
    expect(dockOf(tiles, null)).toEqual([0, 1, 2]);
  });

  it('holds the chosen ones in their order, without those that are gone', () => {
    expect(dockOf(tiles, { dock: ['portal:demo:view.notes', 'portal:gone', 'portal:habits-app'] })).toEqual([2, 0]);
  });

  it('takes a tile out and puts it back at the end', () => {
    const out = togglePin(tiles, null, 'portal:habits-app');
    expect(out.dock).toEqual(['portal:flow-app', 'portal:demo:view.notes']);
    expect(togglePin(tiles, out, 'portal:habits-app').dock).toEqual(['portal:flow-app', 'portal:demo:view.notes', 'portal:habits-app']);
  });

  it('moves with the list where both tiles lie in it', () => {
    const prefs = move(tiles, { dock: ['portal:habits-app', 'portal:flow-app'] }, 0, 1);
    expect(prefs.order).toEqual(['portal:flow-app', 'portal:habits-app', 'portal:demo:view.notes']);
    expect(prefs.dock).toEqual(['portal:flow-app', 'portal:habits-app']);
  });
});

describe('own links', () => {
  it('a new one goes into a chosen bar; removing takes it out of everything', () => {
    const link = { id: 'link:x', name: 'X', url: 'https://x.example/' };
    const added = saveLink({ dock: ['portal:habits-app'] }, link);
    expect(added.dock).toEqual(['portal:habits-app', 'link:x']);
    const colored = setColor(added, 'link:x', ['#1', '#2']);
    const removed = removeLink({ ...colored, order: ['link:x', 'portal:habits-app'] }, 'link:x');
    expect(removed).toEqual({ dock: ['portal:habits-app'], order: ['portal:habits-app'], links: [], colors: {} });
  });

  it('take an address with or without scheme, and only http(s)', () => {
    expect(parseAddress('nas.local:5000')).toBe('http://nas.local:5000/');
    expect(parseAddress('https://x.example/a')).toBe('https://x.example/a');
    expect(parseAddress('javascript:alert(1)')).toBeUndefined();
    expect(parseAddress('ftp://x')).toBeUndefined();
    expect(parseAddress('  ')).toBeUndefined();
  });
});
