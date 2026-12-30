// The launcher's notification service in the portal's service registry (DDSR, emf.services):
// the contract `LauncherNotifications`, served over REST, announced at the broker with the
// application's own client (the app store gives it: ddsr_client_secret, role service-provider).
//
//   notify(title, message?, urgency?, duration?, user?) → id      POST <base>/notify?title=…
//   dismiss(id) → boolean                                          POST <base>/dismiss?id=…
//
// Callers reach it through the portal's gateway (route `notifications`, port LAUNCHER_NOTIFY_PORT,
// permission launcher.notifications:send): the gateway checks the token and the permission, the
// flavor tells a DDSR client to bring a token for the audience `launcher`. A port of its own, so
// that the route of the page (`app`, port 8098) leads to nothing of this.
//
// Without Node packages: the broker speaks XMI over HTTP, and for one contract of plain values a
// fixed document is enough (emf.services docs/WIRE_FORMAT.md). Without LAUNCHER_DDSR_URL nothing
// is announced and the service still answers on its port (on the Pi, in tests).
import { readFileSync } from 'node:fs';

export const INTERFACE = 'LauncherNotifications';
export const VERSION = '1.0.0';
const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:services="http://eclipse.org/fennec/services/1.0"';

const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

/**
 * The contract, the same on every start (its fingerprint sd1 is a hash of it: another text would
 * be another contract beside this one). Plain values only, so no model has to be put at the broker.
 */
const CONTRACT_BODY = `
    <security authenticated="true"/>
    <operations name="notify" description="Shows a notification on the launcher, to everybody or to one user. Returns its id.">
      <parameters name="title" type="string" description="One line, at most 120 characters; plain text."/>
      <parameters name="message" index="1" type="string" optional="true" description="Further text, at most 1000 characters; plain text."/>
      <parameters name="urgency" index="2" type="string" optional="true" defaultValue="normal" description="low, normal, high or critical."/>
      <parameters name="duration" index="3" type="int" optional="true" description="Seconds on screen; 0 = until the user closes it. Without: 6, 10, 30 or 0 by urgency."/>
      <parameters name="user" index="4" type="string" optional="true" description="Only for this user: the subject or the user name of their token. Without: everybody."/>
      <returnValue name="id" type="string"/>
    </operations>
    <operations name="dismiss" description="Takes a notification away again. Returns whether it was still there.">
      <parameters name="id" type="string"/>
      <returnValue name="result" type="boolean"/>
    </operations>`;

const DESCRIPTION = 'Notifications on the start page of the portal (launcher): title, text, urgency and how long they stay.';

/** The contract alone, as the catalog takes it */
export function contractXmi() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<services:ServiceInterface xmi:version="2.0" ${NS} name="${INTERFACE}" version="${VERSION}" description="${DESCRIPTION}">${CONTRACT_BODY}
</services:ServiceInterface>
`;
}

/**
 * The implementation with the contract beside it, as publish and withdraw take it.
 * @param {{provider: string, host: string, basePath: string, issuer: string, audience?: string, version?: string}} o
 */
export function providerXmi({ provider, host, basePath, issuer, audience = 'launcher', version = '0' }) {
  const bindings = (op, n) =>
    Array.from({ length: n }, (_, i) => `\n          <parameterBindings parameter="/1/@operations.${op}/@parameters.${i}" binding="QUERY"/>`).join('');
  const scheme = `\n        <securitySchemes xsi:type="services:BearerTokenScheme" name="portal" issuer="${xml(issuer)}">
          <audiences>${xml(audience)}</audiences>
        </securitySchemes>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<xmi:XMI xmi:version="2.0" ${NS}>
  <services:ServiceProvider name="${xml(provider)}">
    <implementations name="${xml(provider)}-rest" implementationId="node:${xml(provider)}:${xml(version)}" serviceInterfaces="/1">
      <flavors xsi:type="services:RestFlavor" name="rest" host="${xml(host)}" basePath="${xml(basePath)}">${scheme}
        <operationFlavors xsi:type="services:RestOperationFlavor" name="notify" method="POST" path="/notify" operation="/1/@operations.0">${bindings(0, 5)}
        </operationFlavors>
        <operationFlavors xsi:type="services:RestOperationFlavor" name="dismiss" method="POST" path="/dismiss" operation="/1/@operations.1">${bindings(1, 1)}
        </operationFlavors>
      </flavors>
      <properties xsi:type="services:StringProperty" name="ddsr.provider.lang" value="javascript"/>
    </implementations>
  </services:ServiceProvider>
  <services:ServiceInterface name="${INTERFACE}" version="${VERSION}" description="${DESCRIPTION}">${CONTRACT_BODY}
  </services:ServiceInterface>
</xmi:XMI>
`;
}

/** The id of our reference in a lookup result: the reference whose provider has our name */
export function referenceOf(lookup, provider) {
  const providers = [...lookup.matchAll(/<providers\b[^>]*\bname="([^"]*)"/g)].map((m) => m[1]);
  for (const m of lookup.matchAll(/<references\b([^>]*)>/g)) {
    const id = /\bid="([^"]*)"/.exec(m[1])?.[1];
    const index = /\bprovider="\/0\/@providers\.(\d+)"/.exec(m[1])?.[1];
    if (id && index !== undefined && providers[Number(index)] === provider) return id;
  }
  return undefined;
}

/** An error in a broker's Diagnostic (an OK one has neither severity nor code) */
export function diagnosticError(body) {
  const root = /<[\w:]*Diagnostic\b[^>]*>|<[\w:]*diagnostic\b[^>]*>/i.exec(body ?? '')?.[0] ?? '';
  const severity = /\bseverity="([^"]*)"/.exec(root)?.[1];
  if (!severity || severity === 'OK' || severity === 'INFO') return undefined;
  const code = /\bcode="([^"]*)"/.exec(root)?.[1];
  const message = /\bmessage="([^"]*)"/.exec(root)?.[1];
  return `${severity}${code ? ` ${code}` : ''}${message ? `: ${message}` : ''}`;
}

/** Who sent it, for the page: the name of the caller's token, without checking it (the gateway did) */
export function senderOf(authorization) {
  const match = /^Bearer\s+[\w-]+\.([\w-]+)\.[\w-]*$/i.exec(authorization ?? '');
  if (!match) return undefined;
  try {
    const p = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf-8'));
    const name = p.name || p.preferred_username || p.azp || p.client_id;
    return typeof name === 'string' && name ? name.replace(/^service-account-/, '') : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Serves the operations, as the generic REST dispatcher of emf.services would: plain values in the
 * query, the result as text, a fault of the caller as 400 with the reason.
 */
export async function serveOperation(request, response, notifications) {
  const url = new URL(request.url ?? '/', 'http://launcher');
  const send = (status, body, type = 'text/plain; charset=utf-8') => {
    response.writeHead(status, { 'content-type': type });
    response.end(body);
  };
  if (url.pathname === '/api/health') return send(200, 'ok');
  if (request.method !== 'POST') return send(url.pathname === '/notify' || url.pathname === '/dismiss' ? 405 : 404, 'not found');
  const q = url.searchParams;
  const value = (name) => (q.has(name) ? q.get(name) : undefined);
  try {
    if (url.pathname === '/notify') {
      const id = notifications.add(
        { title: value('title'), message: value('message'), urgency: value('urgency'), duration: value('duration'), user: value('user') },
        { sender: senderOf(request.headers.authorization) },
      );
      return send(200, id);
    }
    if (url.pathname === '/dismiss') {
      const id = value('id');
      if (!id) return send(400, 'id is required');
      return send(200, String(notifications.dismiss(id)));
    }
  } catch (e) {
    if (e.status === 400) return send(400, e.message);
    throw e;
  }
  return send(404, 'not found');
}

/**
 * The announcement at the broker: catalog, publish, find the reference, heartbeat; again from the
 * start when the broker lost it or was not there yet; withdrawn on stop.
 */
export class Announcement {
  #o;
  #token;
  #reference;
  #timer;
  #stopped = false;
  #log;

  /**
   * @param {{broker: string, tokenUri?: string, clientId?: string, secret?: string, provider: string,
   *   host: string, basePath: string, issuer: string, audience?: string, version?: string,
   *   heartbeat?: number, fetch?: typeof fetch, log?: (line: string) => void}} o
   */
  constructor(o) {
    this.#o = { heartbeat: 30, fetch: globalThis.fetch, ...o, broker: o.broker.replace(/\/+$/, '') };
    this.#log = o.log ?? ((line) => console.log(line));
  }

  get reference() {
    return this.#reference;
  }

  async #bearer() {
    const { tokenUri, clientId, secret, fetch } = this.#o;
    if (!tokenUri || !clientId || !secret) return {};
    if (!this.#token || this.#token.until < Date.now()) {
      const r = await fetch(tokenUri, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString('base64')}`,
        },
        body: 'grant_type=client_credentials&scope=ddsr-broker',
      });
      if (!r.ok) throw new Error(`token: ${r.status} ${(await r.text()).slice(0, 200)}`);
      const t = await r.json();
      this.#token = { value: t.access_token, until: Date.now() + Math.max(10, (t.expires_in ?? 60) - 30) * 1000 };
    }
    return { authorization: `Bearer ${this.#token.value}` };
  }

  async #call(method, path, body) {
    const headers = { accept: 'application/xml', 'x-ddsr-requestor': this.#o.provider, ...(await this.#bearer()) };
    if (body !== undefined) headers['content-type'] = 'application/xml';
    const r = await this.#o.fetch(`${this.#o.broker}${path}`, { method, headers, body });
    return { status: r.status, body: await r.text() };
  }

  #document() {
    return providerXmi(this.#o);
  }

  /** Announces once; throws if the broker refuses */
  async publish() {
    const catalog = await this.#call('POST', '/catalog', contractXmi());
    // 409 = the same contract is there already
    if (catalog.status >= 300 && catalog.status !== 409) throw new Error(`catalog: ${catalog.status} ${diagnosticError(catalog.body) ?? catalog.body.slice(0, 200)}`);
    const published = await this.#call('POST', `/implementations?heartbeatIntervalSeconds=${this.#o.heartbeat}`, this.#document());
    const fault = diagnosticError(published.body);
    if (published.status >= 300 || fault) throw new Error(`publish: ${published.status} ${fault ?? published.body.slice(0, 200)}`);
    const lookup = await this.#call('GET', `/references?interface=${encodeURIComponent(INTERFACE)}`);
    this.#reference = referenceOf(lookup.body, this.#o.provider);
    if (!this.#reference) throw new Error('published, but the broker lists no reference of ours');
    this.#log(`DDSR: ${INTERFACE} announced as ${this.#o.provider} (${this.#reference}) at ${this.#o.host}${this.#o.basePath}`);
  }

  /** Keeps it announced until stop(): retries with a growing pause, heartbeats, announces anew after a loss */
  start() {
    let pause = 2;
    const again = async () => {
      if (this.#stopped) return;
      try {
        if (!this.#reference) await this.publish();
        else {
          const r = await this.#call('PUT', `/references/${encodeURIComponent(this.#reference)}/heartbeat?intervalSeconds=${this.#o.heartbeat}`);
          if (r.status === 404) {
            this.#log('DDSR: the broker lost the announcement, announcing anew');
            this.#reference = undefined;
            return void (this.#timer = setTimeout(again, 0));
          }
          if (r.status >= 300) throw new Error(`heartbeat: ${r.status} ${diagnosticError(r.body) ?? r.body.slice(0, 200)}`);
        }
        pause = 2;
        this.#timer = setTimeout(again, this.#o.heartbeat * 1000);
      } catch (e) {
        this.#log(`DDSR: ${e.message}; again in ${pause} s`);
        this.#timer = setTimeout(again, pause * 1000);
        pause = Math.min(pause * 2, this.#o.heartbeat);
      }
      this.#timer?.unref?.();
    };
    void again();
  }

  /** Withdraws; the service stays reachable until the caller closes its server afterwards */
  async stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    if (!this.#reference) return;
    try {
      await this.#call('POST', '/implementations/withdraw', this.#document());
      this.#log(`DDSR: ${INTERFACE} withdrawn`);
    } catch (e) {
      this.#log(`DDSR: withdraw failed: ${e.message}`);
    }
    this.#reference = undefined;
  }
}

/** The announcement from the environment, or undefined when there is no broker to announce at */
export function announcementFromEnv(env = process.env, log = (line) => console.log(line)) {
  if (!env.LAUNCHER_DDSR_URL || !env.LAUNCHER_PUBLIC_URL) return undefined;
  // the contract asks callers for a token, and the broker wants to know whose
  if (!env.LAUNCHER_DDSR_ISSUER) {
    log('DDSR: no LAUNCHER_DDSR_ISSUER, the notification service is not announced');
    return undefined;
  }
  let secret = env.LAUNCHER_DDSR_SECRET;
  const file = env.LAUNCHER_DDSR_SECRET_FILE ?? '/run/secrets/ddsr_client_secret';
  if (!secret) {
    try {
      secret = readFileSync(file, 'utf-8').trim();
    } catch {
      /* without a secret: a broker without sign-in (development) */
    }
  }
  const clientId = env.LAUNCHER_DDSR_CLIENT_ID || undefined;
  return new Announcement({
    broker: env.LAUNCHER_DDSR_URL,
    tokenUri: env.LAUNCHER_DDSR_TOKEN_URI || undefined,
    clientId,
    secret,
    provider: env.LAUNCHER_DDSR_PROVIDER || clientId || 'launcher',
    host: env.LAUNCHER_PUBLIC_URL.replace(/\/+$/, ''),
    basePath: env.LAUNCHER_NOTIFY_PATH ?? '/api/launcher/notifications',
    issuer: env.LAUNCHER_DDSR_ISSUER,
    audience: env.LAUNCHER_DDSR_AUDIENCE || 'launcher',
    version: env.LAUNCHER_VERSION || '0',
    log,
  });
}
