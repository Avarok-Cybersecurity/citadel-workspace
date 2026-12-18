/**
 * The page meta tags (src/lib/deployment/page-meta.ts) for a harness page, filled by the app's own
 * citadel-dev-page-meta plugin with the app's own values (src/build/dev-page-meta.ts, vite.config.ts).
 * Each harness index.html carries the tags empty, as the app's does; a screen that reads one (the
 * agent's run command and a workspace's address name the tenant domain) would otherwise throw on
 * render and leave the page blank. The plugin rejects a page without the empty tag, so a new
 * harness page cannot skip it silently.
 *
 * @param {import('vite').UserConfig} appConfig the app's resolved vite.config.ts (loadConfigFromFile)
 * @returns {import('vite').Plugin}
 */
export function harnessPageMeta(appConfig) {
  const pageMeta = appConfig.plugins?.flat(Infinity).find((plugin) => plugin?.name === 'citadel-dev-page-meta');
  if (pageMeta === undefined) throw new Error('vite.config.ts has no citadel-dev-page-meta plugin to fill the page meta tags');
  return { name: 'harness-page-meta', transformIndexHtml: (html) => pageMeta.transformIndexHtml(html) };
}
