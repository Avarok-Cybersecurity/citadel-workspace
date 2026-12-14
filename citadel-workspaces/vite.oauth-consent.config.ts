/**
 * The pq-oauth consent pop-up (oauth-consent.html, src/oauth-popup), built on its own after the app
 * (`npm run build`) into the same dist/, which the tenant Worker serves for /.citadel/authorize
 * (deploy/tenant-worker/control/tenant-oauth.mjs CONSENT_ENTRY).
 *
 * A build of its own, not a second input of vite.config.ts: as a second entry it joined the app's
 * chunk graph, and the app's manualChunks (which decide by what the landing page reaches) then
 * emitted a vendor order in which React was undefined when the landing page ran. Here the pop-up
 * takes the app's compile settings (aliases, esbuild, worker, build constants) and none of its
 * chunking, PWA or public files.
 */
import { defineConfig, loadConfigFromFile, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'path';
import { firstPaintHtml } from './src/build/first-paint-html';

export default defineConfig(async ({ command, mode }): Promise<UserConfig> => {
  const loaded = await loadConfigFromFile({ command, mode, isSsrBuild: false, isPreview: false }, path.resolve(__dirname, 'vite.config.ts'));
  if (loaded === null) throw new Error('vite.config.ts did not load');
  const app: UserConfig = loaded.config;
  if (app.resolve === undefined || app.esbuild === undefined || app.worker === undefined) {
    throw new Error('vite.config.ts gave no resolve, esbuild or worker settings for the consent pop-up');
  }
  return {
    root: __dirname,
    plugins: [react(), firstPaintHtml()],
    resolve: app.resolve,
    esbuild: app.esbuild,
    worker: app.worker,
    define: app.define,
    assetsInclude: app.assetsInclude,
    css: app.css,
    // The app's build already copied public/ into dist/.
    publicDir: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: true,
      rollupOptions: { input: { 'oauth-consent': path.resolve(__dirname, 'oauth-consent.html') } },
    },
  };
});
