/**
 * The sign-in of the launcher's page of its own (page.ts), the page the route shows in a tab of its
 * own: the same sign-in as the portal's (OIDC, authorization code with PKCE, the portal's public
 * client), so that the page calls its server with a token like the module inside the portal does.
 *
 * The route's cookie lets the page itself in, but the gateway hands the launcher no token with it:
 * without one there are no notifications, alarms or choices of the user. Signed in at the portal
 * already, the way to the sign-in and back is a redirect the user hardly sees.
 *
 * Where the sign-in is, the portal says in /runtime-config/identity.xmi (its own UI reads it too).
 * Tokens stay in memory: a reload signs in anew, by the session of the sign-in.
 */

export interface Identity {
  /** The path of the sign-in, e.g. /auth */
  url: string;
  realm: string;
  clientId: string;
}

/** Where the portal's UI reads how it signs in */
export const IDENTITY_CONFIG = '/runtime-config/identity.xmi';
/** Gives the route's cookie anew with a token: the page can be loaded again while the tab lives */
export const SESSION_ENDPOINT = '/api/gateway/session';
/** A token is renewed this long before it runs out */
export const RENEW_BEFORE_MS = 30_000;

const STATE_KEY = 'portal.launcher.signin';

/** The identity of the portal's config (attributes url, realm, clientId), or null */
export function identityOf(xml: string): Identity | null {
  const attr = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(xml)?.[1];
  const url = attr('url');
  const realm = attr('realm');
  const clientId = attr('clientId');
  if (!url || !realm || !clientId) return null;
  return { url: url.replace(/\/+$/, ''), realm, clientId };
}

/** The route a page is served under (its path without the file), e.g. /api/launcher/app: the server is below it */
export function routeOf(pathname: string): string {
  return pathname.replace(/\/[^/]*$/, '');
}

export function endpoints(id: Identity): { auth: string; token: string; logout: string; account: string } {
  const realm = `${id.url}/realms/${encodeURIComponent(id.realm)}`;
  const oidc = `${realm}/protocol/openid-connect`;
  return { auth: `${oidc}/auth`, token: `${oidc}/token`, logout: `${oidc}/logout`, account: `${realm}/account` };
}

/** The claims of a JWT, unchecked (the gateway and the server check it); null if it is none */
export function claimsOf(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4));
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0))));
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Who a token names: the name to show, and the mail address if there is one */
export function userOf(claims: Record<string, unknown> | null): { name: string; email?: string } | null {
  if (!claims) return null;
  const text = (key: string) => (typeof claims[key] === 'string' && (claims[key] as string).trim()) || undefined;
  const name = text('name') ?? ([text('given_name'), text('family_name')].filter(Boolean).join(' ') || undefined) ?? text('preferred_username');
  return name ? { name, email: text('email') } : null;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A random string of URL-safe characters */
export function random(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The S256 challenge of a PKCE verifier */
export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

interface Tokens {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
}

/** The sign-in of the page: start() signs in (or leaves for the sign-in), token() hands out a valid token */
export class SignIn extends EventTarget {
  private access: string | null = null;
  private refreshToken?: string;
  private idToken?: string;
  private expires = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private renewing?: Promise<string | null>;
  private readonly urls: ReturnType<typeof endpoints>;

  /** @param back where the sign-in sends the user back to: this page, without query */
  constructor(
    private readonly id: Identity,
    private readonly back: string,
  ) {
    super();
    this.urls = endpoints(id);
  }

  /**
   * Signed in: true. Coming back from the sign-in, the code becomes the tokens; otherwise the
   * browser goes to the sign-in (and the promise does not settle). An error of the sign-in is thrown.
   */
  async start(): Promise<boolean> {
    const params = new URLSearchParams(location.search);
    const saved = sessionStorage.getItem(STATE_KEY);
    sessionStorage.removeItem(STATE_KEY);
    if (params.has('code') || params.has('error')) {
      history.replaceState(history.state, '', this.back + location.hash);
      const { state, verifier } = saved ? (JSON.parse(saved) as { state: string; verifier: string }) : { state: '', verifier: '' };
      if (params.has('error')) throw new Error(params.get('error_description') || params.get('error') || 'Anmeldung fehlgeschlagen');
      if (!state || params.get('state') !== state) return this.leave();
      await this.exchange({
        grant_type: 'authorization_code',
        code: params.get('code')!,
        redirect_uri: this.back,
        client_id: this.id.clientId,
        code_verifier: verifier,
      });
      return true;
    }
    return this.leave();
  }

  /** A token valid for a while more, renewed if needed; null if the sign-in is gone */
  async token(): Promise<string | null> {
    if (this.access && Date.now() < this.expires - RENEW_BEFORE_MS) return this.access;
    return this.renew();
  }

  user(): { name: string; email?: string } | null {
    return userOf(this.access ? claimsOf(this.access) : null);
  }

  /** The page to change the password, in a tab of its own */
  account(): void {
    window.open(this.urls.account, '_blank', 'noopener');
  }

  /** Signs out at the portal and comes back to the sign-in */
  logout(): void {
    clearTimeout(this.timer);
    const params = new URLSearchParams({ client_id: this.id.clientId, post_logout_redirect_uri: this.back });
    if (this.idToken) params.set('id_token_hint', this.idToken);
    this.access = null;
    location.assign(`${this.urls.logout}?${params}`);
  }

  destroy(): void {
    clearTimeout(this.timer);
  }

  private renew(): Promise<string | null> {
    if (!this.renewing) {
      this.renewing = (async () => {
        if (this.refreshToken) {
          try {
            await this.exchange({ grant_type: 'refresh_token', refresh_token: this.refreshToken, client_id: this.id.clientId });
            return this.access;
          } catch {
            /* the session is gone: sign in anew */
          }
        }
        this.access = null;
        void this.leave();
        return null;
      })().finally(() => (this.renewing = undefined));
    }
    return this.renewing;
  }

  private async exchange(form: Record<string, string>): Promise<void> {
    const r = await fetch(this.urls.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
      cache: 'no-store',
    });
    if (!r.ok) throw new Error(`Anmeldung: ${r.status}`);
    const tokens = (await r.json()) as Tokens;
    if (!tokens.access_token) throw new Error('Anmeldung: kein Token');
    const first = !this.access;
    this.access = tokens.access_token;
    this.refreshToken = tokens.refresh_token ?? this.refreshToken;
    this.idToken = tokens.id_token ?? this.idToken;
    const exp = Number(claimsOf(tokens.access_token)?.exp);
    this.expires = Number.isFinite(exp) && exp > 0 ? exp * 1000 : Date.now() + (tokens.expires_in ?? 300) * 1000;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.renew(), Math.max(5_000, this.expires - Date.now() - RENEW_BEFORE_MS));
    // the route's cookie with the new token: a reload of the page is let in while the tab lives
    void fetch(SESSION_ENDPOINT, { method: 'POST', headers: { authorization: `Bearer ${this.access}` }, credentials: 'same-origin' }).catch(() => undefined);
    if (!first) this.dispatchEvent(new Event('change'));
  }

  /** To the sign-in; back here with a code */
  private async leave(): Promise<boolean> {
    const state = random();
    const verifier = random(48);
    sessionStorage.setItem(STATE_KEY, JSON.stringify({ state, verifier }));
    const params = new URLSearchParams({
      client_id: this.id.clientId,
      redirect_uri: this.back,
      response_type: 'code',
      response_mode: 'query',
      scope: 'openid',
      state,
      code_challenge: await challengeOf(verifier),
      code_challenge_method: 'S256',
      ui_locales: 'de',
    });
    location.assign(`${this.urls.auth}?${params}`);
    return new Promise<boolean>(() => undefined);
  }
}
