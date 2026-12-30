import { describe, expect, it } from 'vitest';
import { challengeOf, claimsOf, endpoints, identityOf, routeOf, userOf } from '../src/signin';

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

describe('the sign-in of the page of its own', () => {
  it('reads the portal identity config', () => {
    const xml = `<?xml version="1.0"?><portalconfig:IdentityConfig xmlns:xmi="http://www.omg.org/XMI" provider="keycloak" url="/auth/" realm="portal" clientId="portal-ui"/>`;
    expect(identityOf(xml)).toEqual({ url: '/auth', realm: 'portal', clientId: 'portal-ui' });
    expect(identityOf('<x url="/auth" realm="portal"/>')).toBeNull();
    expect(endpoints({ url: '/auth', realm: 'portal', clientId: 'portal-ui' })).toEqual({
      auth: '/auth/realms/portal/protocol/openid-connect/auth',
      token: '/auth/realms/portal/protocol/openid-connect/token',
      logout: '/auth/realms/portal/protocol/openid-connect/logout',
      account: '/auth/realms/portal/account',
    });
  });

  it('knows the route from the page path', () => {
    expect(routeOf('/api/launcher/app/')).toBe('/api/launcher/app');
    expect(routeOf('/api/launcher/app/index.html')).toBe('/api/launcher/app');
    expect(routeOf('/x/start/')).toBe('/x/start');
  });

  it('names the user of a token, umlauts too', () => {
    expect(userOf(claimsOf(jwt({ preferred_username: 'admin' })))).toEqual({ name: 'admin', email: undefined });
    expect(userOf(claimsOf(jwt({ given_name: 'Jürgen', family_name: 'Groß', email: 'j@x', preferred_username: 'j' })))).toEqual({ name: 'Jürgen Groß', email: 'j@x' });
    expect(userOf(claimsOf(jwt({ name: 'Änne', preferred_username: 'a' })))?.name).toBe('Änne');
    expect(claimsOf('kein-token')).toBeNull();
    expect(userOf(claimsOf(jwt({ sub: 'x' })))).toBeNull();
  });

  it('makes the S256 challenge of RFC 7636', async () => {
    expect(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});

describe('the portal applications without PortalApps', () => {
  it('asks the session endpoint by POST with the token, and sees a change', async () => {
    const { portalState, versionOf } = await import('../../html/portal-apps.js');
    const calls: { url: string; method?: string; auth?: string | null }[] = [];
    const answer = { shortcuts: [{ id: 'habits-app', label: 'Gewohnheiten', icon: 'check', path: '/api/habits/app', display: 'tab' }] };
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method, auth: new Headers(init.headers).get('authorization') });
      return url.endsWith('/portalapps/apps') ? new Response('', { status: 404 }) : Response.json(answer);
    }) as typeof fetch;
    try {
      const state = await portalState('tok');
      expect(calls.at(-1)).toEqual({ url: '/api/gateway/session', method: 'POST', auth: 'Bearer tok' });
      expect(state.apps).toMatchObject([{ id: 'portal:habits-app', name: 'Gewohnheiten', tab: true, href: '/api/habits/app/' }]);
      expect(state.version).toBe(versionOf(answer));
      expect(versionOf({ shortcuts: [] })).not.toBe(state.version);
    } finally {
      globalThis.fetch = original;
    }
  });
});
