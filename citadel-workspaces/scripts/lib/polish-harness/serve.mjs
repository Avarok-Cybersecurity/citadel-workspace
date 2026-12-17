/**
 * Serves the REAL components, unmodified, on a bare page, so a gate can measure what a browser
 * lays out instead of what jsdom (which has no layout) asserts.
 *
 * Not the app: no router, no agent, no WASM. The components under test are imported from
 * `src/` through the same `@` alias and the same Tailwind/PostCSS pipeline the app uses, so the
 * classes that decide spacing are the shipped ones. What a scenario fakes is its INPUT (a
 * roster, a message list), never the component.
 */
import { build, loadConfigFromFile, preview } from 'vite';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import react from '@vitejs/plugin-react-swc';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stubWasmClient } from '../stub-wasm-client.mjs';
import { boundPort } from '../free-port.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = resolve(HERE, '..', '..', '..');

/**
 * Built once, then served as static files. A dev server transforms modules on first request and keeps an HMR
 * socket open; a page whose first render raced either one came up blank (its socket failed at ~90 ms, the vite
 * client polled for a "restart" and reloaded the page under the measurement, aborting its module loads), and
 * only a later, clean page rendered. A built bundle has neither a compile to race nor a socket to lose, so the
 * first render is the only render. Served on a port the OS picks (0): concurrent runs never contend for one.
 */
export async function serveHarness() {
  // The cdoc worker is emitted as the app emits it (an ES module worker, vite.config.ts): a
  // screen that can reach Citadel Docs (sharing a document reaches its sync) reaches the worker,
  // and Vite's default IIFE worker cannot hold the glue's dynamic import.
  const app = await loadConfigFromFile({ command: 'build', mode: 'production', isSsrBuild: false, isPreview: false }, resolve(APP_ROOT, 'vite.config.ts'));
  if (app === null || app.config.worker === undefined) throw new Error('vite.config.ts gave no worker settings');
  // The page meta tags (lib/deployment/page-meta.ts) a local page reads, filled by the app's own dev plugin
  // with the app's own values: index.html here carries them empty, as the app's does, and a screen that
  // needs one (the agent's run command names the tenant domain) would otherwise throw and render nothing.
  const pageMeta = app.config.plugins?.flat(Infinity).find((plugin) => plugin?.name === 'citadel-dev-page-meta');
  if (pageMeta === undefined) throw new Error('vite.config.ts has no citadel-dev-page-meta plugin to fill the page meta tags');
  const outDir = mkdtempSync(join(tmpdir(), 'polish-harness-'));
  await build({
    root: HERE,
    configFile: false,
    logLevel: 'error',
    worker: app.config.worker,
    // The app's build constants (__BUILD_SEQ__, vite.config.ts), which shipped modules read when they load.
    define: { ...app.config.define, __POLISH_MATERIAL__: JSON.stringify(process.env.POLISH_MATERIAL ?? '') },
    plugins: [react(), stubWasmClient(), { name: 'polish-harness-page-meta', transformIndexHtml: (html) => pageMeta.transformIndexHtml(html) }],
    css: { postcss: APP_ROOT },
    resolve: {
      alias: {
        '@': resolve(APP_ROOT, 'src'),
        'virtual:pwa-register/react': resolve(APP_ROOT, 'src/test/pwa-register-stub.ts'),
        'virtual:pwa-register': resolve(APP_ROOT, 'src/test/pwa-register-stub.ts'),
      },
    },
    build: { outDir, emptyOutDir: true, minify: false, chunkSizeWarningLimit: 100_000 },
  });
  // The default look's typefaces (lib/theme/material/look-fonts.ts), so text is measured in them. Only these:
  // the rest of public/ stays unserved here, as it always was, so no scenario reaches an asset it did not before.
  cpSync(resolve(APP_ROOT, 'public', 'fonts', 'celestial'), join(outDir, 'fonts', 'celestial'), { recursive: true });
  const server = await preview({ root: HERE, configFile: false, logLevel: 'error', build: { outDir }, preview: { port: 0, strictPort: true, host: '127.0.0.1' } });
  return {
    origin: `http://127.0.0.1:${boundPort(server)}`,
    close: async () => { await server.close(); rmSync(outDir, { recursive: true, force: true }); },
  };
}
