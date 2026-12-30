/**
 * The launcher on a page of its own (src/page.ts): dist-portal/page/ with index.html and
 * launcher.js, which the server hands out at the route's root (LAUNCHER_PAGE). The same launcher as
 * the module, with the same styles (those of html/index.html), and Vue is not needed: the page
 * stands without the portal's import map.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

const page = readFileSync(resolve(__dirname, '../html/index.html'), 'utf-8');
const css = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1];
if (!css) throw new Error('html/index.html has no <style>');

const INDEX = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b1220">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>Launcher</title>
<style>
  html, body { margin: 0; height: 100%; background: #0b1220; color: #fff; overflow: hidden; }
  #launcher { position: fixed; inset: 0; }
  .failed { font: 15px/1.5 system-ui, sans-serif; max-width: 34em; margin: 30vh auto 0; padding: 0 20px; opacity: .85; }
</style>
<script type="module" src="launcher.js"></script>
</head>
<body>
<div id="launcher"></div>
</body>
</html>
`;

function withIndex(): Plugin {
  return {
    name: 'launcher-page-index',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'index.html', source: INDEX });
    },
  };
}

export default defineConfig({
  root: __dirname,
  plugins: [withIndex()],
  define: { __LAUNCHER_CSS__: JSON.stringify(css), 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: resolve(__dirname, '../dist-portal/page'),
    emptyOutDir: true,
    lib: { entry: resolve(__dirname, 'src/page.ts'), formats: ['es'], fileName: () => 'launcher.js' },
  },
});
