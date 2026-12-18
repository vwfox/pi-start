/**
 * The styles of html/index.html, for a shadow root inside the portal: :root and html become the
 * host, body the element that stands in for it (.launcher-body). What was fixed to the window — the
 * pictures and their shade — is fixed to the view's area instead, which the page fills.
 */
export function shadowCss(css: string): string {
  return (
    css
      .replace(/:root\b/g, ':host')
      .replace(/(^|[\s,}])html,\s*body\s*\{/g, '$1:host, .launcher-body {')
      .replace(/(^|[\s,}])body\s*\{/g, '$1.launcher-body {')
      .replace(/(\.bg|\.shade|\.note)\s*\{\s*position:\s*fixed;/g, '$1 { position: absolute;') + PORTAL_CSS
  );
}

/** What differs in the portal: the page is as large as the view's area, not the window */
const PORTAL_CSS = `
:host { display: block; position: relative; height: 100%; min-height: 420px; overflow: hidden; }
.launcher-body { position: relative; height: 100%; overflow: hidden; }
`;
