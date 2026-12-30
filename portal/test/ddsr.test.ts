import { describe, expect, it } from 'vitest';
import { Announcement, announcementFromEnv, contractXmi, diagnosticError, providerXmi, referenceOf, senderOf } from '../server/ddsr.mjs';

const OPTIONS = { provider: 'app-launcher', host: 'http://localhost:9090', basePath: '/api/launcher/notifications', issuer: 'http://localhost:9090/auth/realms/portal' };

describe('the documents for the broker', () => {
  it('announce the same contract in the catalog and beside the implementation', () => {
    const body = (s: string) => s.slice(s.indexOf('<security '), s.lastIndexOf('</operations>'));
    expect(body(contractXmi())).toBe(body(providerXmi(OPTIONS)));
    expect(contractXmi()).toContain('name="LauncherNotifications" version="1.0.0"');
  });

  it('bind every argument to the query, and ask callers for a token of the launcher', () => {
    const doc = providerXmi(OPTIONS);
    expect(doc.match(/binding="QUERY"/g)).toHaveLength(6);
    expect(doc).toContain('host="http://localhost:9090" basePath="/api/launcher/notifications"');
    expect(doc).toContain('issuer="http://localhost:9090/auth/realms/portal"');
    expect(doc).toContain('<audiences>launcher</audiences>');
    expect(doc).toContain('implementationId="node:app-launcher:0"');
  });

  it('escape what comes from the environment', () => {
    expect(providerXmi({ ...OPTIONS, provider: 'a"<b' })).toContain('name="a&quot;&lt;b"');
  });
});

describe('the answers of the broker', () => {
  it('name our reference by the provider', () => {
    const lookup = `<services:LocalServiceRegistry name="lookup-result">
      <references id="r-other" provider="/0/@providers.0"/>
      <references id="r-ours" provider="/0/@providers.1"><properties name="x"/></references>
      <providers name="someone"/><providers name="app-launcher"/></services:LocalServiceRegistry>`;
    expect(referenceOf(lookup, 'app-launcher')).toBe('r-ours');
    expect(referenceOf(lookup, 'nobody')).toBeUndefined();
  });

  it('tell an error from an OK diagnostic', () => {
    expect(diagnosticError('<services:Diagnostic xmi:version="2.0"/>')).toBeUndefined();
    expect(diagnosticError('<services:Diagnostic severity="ERROR" code="216" message="issuer must be set"/>')).toBe('ERROR 216: issuer must be set');
  });

  it('name the sender by the token', () => {
    const jwt = (c: object) => `Bearer x.${Buffer.from(JSON.stringify(c)).toString('base64url')}.y`;
    expect(senderOf(jwt({ azp: 'app-washer' }))).toBe('app-washer');
    expect(senderOf(jwt({ preferred_username: 'service-account-app-washer' }))).toBe('app-washer');
    expect(senderOf(undefined)).toBeUndefined();
  });
});

describe('the announcement', () => {
  /** A broker that remembers one reference, and an identity that hands out tokens */
  function broker() {
    const calls: string[] = [];
    let reference: string | undefined;
    let n = 0;
    const fetch = async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const path = url.replace('http://broker/ddsr/rest', '');
      const auth = (init.headers as Record<string, string>)?.authorization ?? '';
      if (!url.startsWith('http://idp')) calls.push(`${method} ${path.split('?')[0]} ${auth.split(' ')[0]}`);
      const xml = (status: number, body = '<services:Diagnostic/>') => new Response(body, { status });
      if (url === 'http://idp/token') return Response.json({ access_token: `t${++n}`, expires_in: 300 });
      if (path === '/catalog') return xml(409);
      if (path.startsWith('/implementations?')) return (reference = `r${n}`), xml(200);
      if (path === '/implementations/withdraw') return (reference = undefined), xml(200);
      if (path.startsWith('/references?')) return xml(200, `<references id="${reference}" provider="/0/@providers.0"/><providers name="app-launcher"/>`);
      if (path.includes('/heartbeat')) return xml(path.includes(`/references/${reference}/`) ? 200 : 404);
      return xml(404);
    };
    return { calls, fetch: fetch as unknown as typeof globalThis.fetch, forget: () => (reference = undefined) };
  }

  it('signs in, puts the contract in the catalog, publishes and finds its reference', async () => {
    const b = broker();
    const a = new Announcement({ ...OPTIONS, broker: 'http://broker/ddsr/rest/', tokenUri: 'http://idp/token', clientId: 'app-launcher', secret: 's', fetch: b.fetch, log: () => {} });
    await a.publish();
    expect(a.reference).toBe('r1');
    expect(b.calls).toEqual(['POST /catalog Bearer', 'POST /implementations Bearer', 'GET /references Bearer']);
    await a.stop();
    expect(b.calls.at(-1)).toBe('POST /implementations/withdraw Bearer');
    expect(a.reference).toBeUndefined();
  });

  it('announces anew when the broker lost it', async () => {
    const b = broker();
    const lines: string[] = [];
    const a = new Announcement({ ...OPTIONS, broker: 'http://broker/ddsr/rest', heartbeat: 0.01, fetch: b.fetch, log: (l: string) => lines.push(l) });
    a.start();
    await new Promise((ok) => setTimeout(ok, 40));
    b.forget();
    await new Promise((ok) => setTimeout(ok, 60));
    await a.stop();
    expect(lines.some((l) => l.includes('lost the announcement'))).toBe(true);
    expect(lines.filter((l) => l.includes('announced as')).length).toBeGreaterThanOrEqual(2);
  });

  it('is not made without broker, public address or issuer', () => {
    const env = { LAUNCHER_DDSR_URL: 'http://b', LAUNCHER_PUBLIC_URL: 'http://p', LAUNCHER_DDSR_ISSUER: 'http://i', LAUNCHER_DDSR_SECRET_FILE: '/nonexistent' };
    expect(announcementFromEnv(env, () => {})).toBeInstanceOf(Announcement);
    expect(announcementFromEnv({ ...env, LAUNCHER_DDSR_URL: '' }, () => {})).toBeUndefined();
    expect(announcementFromEnv({ ...env, LAUNCHER_PUBLIC_URL: '' }, () => {})).toBeUndefined();
    expect(announcementFromEnv({ ...env, LAUNCHER_DDSR_ISSUER: '' }, () => {})).toBeUndefined();
  });
});
