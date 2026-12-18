/**
 * The launcher as a module of the portal: dist-portal/view.launcher/ with index.js and
 * manifest.json, and the same as a zip for the catalogue (dist-portal/view.launcher.zip).
 *
 * vue stays a bare import: the portal's import map points it at the portal's Vue. The styles are
 * those of html/index.html, read at build time into __LAUNCHER_CSS__: the page on the Pi and the
 * one in the portal look the same without a copy of them.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const page = readFileSync(resolve(__dirname, '../html/index.html'), 'utf-8');
const css = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1];
if (!css) throw new Error('html/index.html has no <style>');
const manifest = readFileSync(resolve(__dirname, 'manifest.json'), 'utf-8');

function withManifest(): Plugin {
  return {
    name: 'launcher-manifest',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: manifest });
    },
  };
}

export default defineConfig({
  root: __dirname,
  plugins: [withManifest()],
  define: { __LAUNCHER_CSS__: JSON.stringify(css), 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: resolve(__dirname, '../dist-portal/view.launcher'),
    emptyOutDir: true,
    lib: { entry: resolve(__dirname, 'src/index.ts'), formats: ['es'], fileName: () => 'index.js' },
    rollupOptions: { external: ['vue'] },
  },
  test: { environment: 'node' },
});
