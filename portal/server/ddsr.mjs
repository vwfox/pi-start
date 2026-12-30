// The launcher's services in the portal's service registry (DDSR, emf.services): the contracts
// `LauncherNotifications` (what happened) and `LauncherMessages` (what holds), served over REST,
// announced at the broker with the application's own client (the app store gives it:
// ddsr_client_secret, role service-provider).
//
//   notify(title, message?, urgency?, duration?, user?) → id      POST <base>/notify?title=…
//   dismiss(id) → boolean                                          POST <base>/dismiss?id=…
//
//   raise(key, title, message?, urgency?, user?, acknowledgeable?, actions?) → active | acknowledged
//                                                                  POST <base>/raise?key=…&title=…
//   clear(key) → boolean                                           POST <base>/clear?key=…
//   acknowledged() → key, a broadcast                              GET  <base>/acknowledged (SSE)
//   answer(key) → the button it was acknowledged with              POST <base>/answer?key=…
//
// Callers reach them through the portal's gateway (route `notifications`, port LAUNCHER_NOTIFY_PORT,
// permission launcher.notifications:send): the gateway checks the token and the permission, the
// flavor tells a DDSR client to bring a token for the audience `launcher`. A port of its own, so
// that the route of the page (`app`, port 8098) leads to nothing of this.
//
// Without Node packages: the broker speaks XMI over HTTP, and for contracts of plain values a
// fixed document is enough (emf.services docs/WIRE_FORMAT.md). Without LAUNCHER_DDSR_URL nothing
// is announced and the service still answers on its port (on the Pi, in tests).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const INTERFACE = 'LauncherNotifications';
export const VERSION = '1.0.0';
const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:services="http://eclipse.org/fennec/services/1.0"';

const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

/**
 * A contract and how its operations are called; every argument goes into the query.
 * @typedef {{name: string, version: string, description: string, body: string, suffix?: string,
 *   operations: Array<{name: string, method: string, parameters: number}>}} Contract
 */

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

/** @type {Contract} */
export const NOTIFICATIONS = {
  name: INTERFACE,
  version: VERSION,
  description: DESCRIPTION,
  body: CONTRACT_BODY,
  operations: [
    { name: 'notify', method: 'POST', parameters: 5 },
    { name: 'dismiss', method: 'POST', parameters: 1 },
  ],
};

/**
 * The persistent messages (messages.mjs): a contract of its own, so the one above keeps its
 * fingerprint and its callers. An acknowledgement is told as the key alone, a plain value again.
 * @type {Contract}
 */
export const MESSAGES = {
  name: 'LauncherMessages',
  version: '1.1.0',
  description: 'Alarms on the start page of the portal (launcher) that stay for as long as a condition holds: until the sender clears them or a user acknowledges them with one of the buttons the sender named.',
  suffix: 'messages',
  operations: [
    { name: 'raise', method: 'POST', parameters: 7 },
    { name: 'clear', method: 'POST', parameters: 1 },
    { name: 'acknowledged', method: 'GET', parameters: 0 },
    { name: 'answer', method: 'POST', parameters: 1 },
  ],
  body: `
    <security authenticated="true"/>
    <operations name="raise" description="The condition holds: shows the message, or changes the one with this key in place. One that a user acknowledged stays away until it was cleared. Returns active, or acknowledged.">
      <parameters name="key" type="string" description="Names the condition among those of the caller, e.g. window/kitchen; at most 200 characters."/>
      <parameters name="title" index="1" type="string" description="One line, at most 120 characters; plain text."/>
      <parameters name="message" index="2" type="string" optional="true" description="Further text, at most 1000 characters; plain text."/>
      <parameters name="urgency" index="3" type="string" optional="true" defaultValue="normal" description="low, normal, high or critical."/>
      <parameters name="user" index="4" type="string" optional="true" description="Only for this user: the subject or the user name of their token. Without: everybody."/>
      <parameters name="acknowledgeable" index="5" type="boolean" optional="true" defaultValue="true" description="Whether a user can acknowledge it; false: only the caller takes it away."/>
      <parameters name="actions" index="6" type="string" optional="true" description="The buttons, separated by |, e.g. Fenster geschlossen|Ignorieren; at most 4 of 30 characters. Every one acknowledges; answer tells which. Without: one button Bestätigen."/>
      <returnValue name="result" type="string"/>
    </operations>
    <operations name="clear" description="The condition is over: takes the message away everywhere. Returns whether there was one.">
      <parameters name="key" type="string"/>
      <returnValue name="result" type="boolean"/>
    </operations>
    <operations name="acknowledged" description="The key of each message of the caller as a user acknowledges it, from the connect on. What was acknowledged before, raise answers.">
      <returnValue name="key" type="string" upperBound="-1" delivery="BROADCAST"/>
    </operations>
    <operations name="answer" description="Which button a user acknowledged the caller's message with: the latest message of this key, also when it was cleared since. Empty while none was acknowledged.">
      <parameters name="key" type="string"/>
      <returnValue name="result" type="string"/>
    </operations>`,
};

/** The contract alone, as the catalog takes it */
export function contractXmi(contract = NOTIFICATIONS) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<services:ServiceInterface xmi:version="2.0" ${NS} name="${contract.name}" version="${contract.version}" description="${contract.description}">${contract.body}
</services:ServiceInterface>
`;
}

/**
 * The implementation with the contract beside it, as publish and withdraw take it.
 * @param {{provider: string, host: string, basePath: string, issuer: string, audience?: string, version?: string, contract?: Contract}} o
 */
export function providerXmi({ provider, host, basePath, issuer, audience = 'launcher', version = '0', contract = NOTIFICATIONS }) {
  const bindings = (op, n) =>
    Array.from({ length: n }, (_, i) => `\n          <parameterBindings parameter="/1/@operations.${op}/@parameters.${i}" binding="QUERY"/>`).join('');
  const operations = contract.operations
    .map(
      ({ name, method, parameters }, i) => `
        <operationFlavors xsi:type="services:RestOperationFlavor" name="${name}" method="${method}" path="/${name}" operation="/1/@operations.${i}">${bindings(i, parameters)}
        </operationFlavors>`,
    )
    .join('');
  const own = contract.suffix ? `-${contract.suffix}` : '';
  const scheme = `\n        <securitySchemes xsi:type="services:BearerTokenScheme" name="portal" issuer="${xml(issuer)}">
          <audiences>${xml(audience)}</audiences>
        </securitySchemes>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<xmi:XMI xmi:version="2.0" ${NS}>
  <services:ServiceProvider name="${xml(provider)}">
    <implementations name="${xml(provider)}${own}-rest" implementationId="node:${xml(provider)}${own}:${xml(version)}" serviceInterfaces="/1">
      <flavors xsi:type="services:RestFlavor" name="rest" host="${xml(host)}" basePath="${xml(basePath)}">${scheme}${operations}
      </flavors>
      <properties xsi:type="services:StringProperty" name="ddsr.provider.lang" value="javascript"/>
    </implementations>
  </services:ServiceProvider>
  <services:ServiceInterface name="${contract.name}" version="${contract.version}" description="${contract.description}">${contract.body}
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

/** The claims of the caller's token, without checking it (the gateway did) */
function claimsOf(authorization) {
  const match = /^Bearer\s+[\w-]+\.([\w-]+)\.[\w-]*$/i.exec(authorization ?? '');
  if (!match) return undefined;
  try {
    return JSON.parse(Buffer.from(match[1], 'base64url').toString('utf-8')) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Who sent it, for the page */
export function senderOf(authorization) {
  const p = claimsOf(authorization);
  const name = p?.name || p?.preferred_username || p?.azp || p?.client_id;
  return typeof name === 'string' && name ? name.replace(/^service-account-/, '') : undefined;
}

/** Whose keys a caller's are: the subject of the token; all callers without one share theirs */
export function ownerOf(authorization) {
  const sub = claimsOf(authorization)?.sub;
  return typeof sub === 'string' ? sub : '';
}

/** One value of a broadcast, as emf.services sends it over REST (docs/WIRE_FORMAT.md, a stream over REST) */
export function valueEvent(value) {
  const data = `<?xml version="1.0" encoding="UTF-8"?>
<services:ServiceInvocationResult xmi:version="2.0" ${NS}>
  <value xsi:type="services:StringProperty" name="result" value="${xml(value)}"/>
</services:ServiceInvocationResult>
`;
  const event = {
    specversion: '1.0',
    id: randomUUID(),
    source: `/provider/${MESSAGES.name}`,
    type: 'org.eclipse.fennec.services.broadcast',
    datacontenttype: 'application/xml',
    dataschema: 'http://eclipse.org/fennec/services/1.0',
    time: new Date().toISOString(),
    data,
  };
  return `event: value\ndata: ${JSON.stringify(event)}\n\n`;
}

/** The acknowledgements of the caller's messages, until it hangs up; a comment every 10 s keeps the line */
function serveAcknowledged(request, response, messages) {
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive' });
  response.write(': connected\n\n');
  const stop = messages.listenAcknowledged(ownerOf(request.headers.authorization), (key) => response.write(valueEvent(key)));
  const beat = setInterval(() => response.write(': keepalive\n\n'), 10_000);
  const end = () => {
    clearInterval(beat);
    stop();
  };
  request.on('close', end);
  response.on('error', end);
}

/**
 * Serves the operations, as the generic REST dispatcher of emf.services would: plain values in the
 * query, the result as text, a fault of the caller as 400 with the reason.
 */
export async function serveOperation(request, response, notifications, messages) {
  const url = new URL(request.url ?? '/', 'http://launcher');
  const send = (status, body, type = 'text/plain; charset=utf-8') => {
    response.writeHead(status, { 'content-type': type });
    response.end(body);
  };
  if (url.pathname === '/api/health') return send(200, 'ok');
  const operation = [...NOTIFICATIONS.operations, ...MESSAGES.operations].find((o) => url.pathname === `/${o.name}`);
  if (!operation) return send(404, 'not found');
  if (request.method !== operation.method) return send(405, `${operation.method} only`);
  if (operation.name === 'acknowledged') return serveAcknowledged(request, response, messages);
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
    const owner = ownerOf(request.headers.authorization);
    if (url.pathname === '/raise') {
      const input = Object.fromEntries(['key', 'title', 'message', 'urgency', 'user', 'acknowledgeable', 'actions'].map((name) => [name, value(name)]));
      return send(200, messages.raise(input, { owner, sender: senderOf(request.headers.authorization) }));
    }
    if (url.pathname === '/clear') return send(200, String(messages.clear(value('key'), { owner })));
    if (url.pathname === '/answer') return send(200, messages.answer(value('key'), { owner }));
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
   *   host: string, basePath: string, issuer: string, audience?: string, version?: string, contract?: Contract,
   *   heartbeat?: number, fetch?: typeof fetch, log?: (line: string) => void}} o
   */
  constructor(o) {
    this.#o = { heartbeat: 30, contract: NOTIFICATIONS, fetch: globalThis.fetch, ...o, broker: o.broker.replace(/\/+$/, '') };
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
    const catalog = await this.#call('POST', '/catalog', contractXmi(this.#o.contract));
    // 409 = the same contract is there already
    if (catalog.status >= 300 && catalog.status !== 409) throw new Error(`catalog: ${catalog.status} ${diagnosticError(catalog.body) ?? catalog.body.slice(0, 200)}`);
    const published = await this.#call('POST', `/implementations?heartbeatIntervalSeconds=${this.#o.heartbeat}`, this.#document());
    const fault = diagnosticError(published.body);
    if (published.status >= 300 || fault) throw new Error(`publish: ${published.status} ${fault ?? published.body.slice(0, 200)}`);
    const lookup = await this.#call('GET', `/references?interface=${encodeURIComponent(this.#o.contract.name)}`);
    this.#reference = referenceOf(lookup.body, this.#o.provider);
    if (!this.#reference) throw new Error('published, but the broker lists no reference of ours');
    this.#log(`DDSR: ${this.#o.contract.name} announced as ${this.#o.provider} (${this.#reference}) at ${this.#o.host}${this.#o.basePath}`);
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
      this.#log(`DDSR: ${this.#o.contract.name} withdrawn`);
    } catch (e) {
      this.#log(`DDSR: withdraw failed: ${e.message}`);
    }
    this.#reference = undefined;
  }
}

/** The announcement from the environment, or undefined when there is no broker to announce at */
export function announcementFromEnv(env = process.env, log = (line) => console.log(line), contract = NOTIFICATIONS) {
  if (!env.LAUNCHER_DDSR_URL || !env.LAUNCHER_PUBLIC_URL) return undefined;
  // the contract asks callers for a token, and the broker wants to know whose
  if (!env.LAUNCHER_DDSR_ISSUER) {
    log(`DDSR: no LAUNCHER_DDSR_ISSUER, ${contract.name} is not announced`);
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
    contract,
    log,
  });
}
