import type { Plugin, PreviewServer } from 'vite';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';

/**
 * The page meta tags (src/lib/deployment/page-meta.ts) for pages the vite dev and preview servers
 * serve. Every deployment fills index.html's empty tags with its OWN value -- the hosted Worker
 * from wrangler.toml, the nginx image from its environment -- and a local page is no exception:
 * the values are passed in explicitly by vite.config.ts, never assumed here. `vite build` is
 * untouched, so the bundle keeps every tag empty for whoever serves it.
 *
 * The values are the dev page's, and only the tags a local page reads: a page with no control
 * plane never shows the create flow, so it needs no Turnstile key and no billing.
 */
const PLUGIN_NAME: string = 'citadel-dev-page-meta';

export type PageMetaValues = Readonly<Record<string, string>>;

/** A value that can sit inside a double-quoted attribute without closing it. */
const ATTRIBUTE_SAFE: RegExp = /^[A-Za-z0-9._:/-]+$/;

/** `html` with each named empty meta tag given its value. A tag that is not there is an error. */
export function fillPageMeta(html: string, values: PageMetaValues): string {
  let out: string = html;
  for (const [name, value] of Object.entries(values)) {
    if (!ATTRIBUTE_SAFE.test(value)) throw new Error(`${PLUGIN_NAME}: ${name}'s value ${JSON.stringify(value)} is not attribute-safe`);
    const empty: string = `name="${name}" content=""`;
    if (!out.includes(empty)) throw new Error(`${PLUGIN_NAME}: index.html has no empty <meta name="${name}">`);
    out = out.replace(empty, `name="${name}" content="${value}"`);
  }
  return out;
}

/**
 * Whether preview should answer `url` with index.html: the page itself, or a navigation the SPA
 * fallback would answer with it (no file extension, HTML accepted). Every other path is a file.
 */
export function servesIndex(url: string, accept: string): boolean {
  const path: string = url.split(/[?#]/)[0] ?? '';
  if (path === '/' || path === '/index.html') return true;
  const last: string = path.split('/').pop() ?? '';
  return !last.includes('.') && accept.includes('text/html');
}

/**
 * `readBuiltIndex` reads the built index.html (preview serves the build); the plugin does no I/O
 * of its own.
 */
export function devPageMetaPlugin(values: PageMetaValues, readBuiltIndex: () => string): Plugin {
  return {
    name: PLUGIN_NAME,
    apply: 'serve',
    transformIndexHtml(html: string): string {
      return fillPageMeta(html, values);
    },
    configurePreviewServer(server: PreviewServer): void {
      const headers: OutgoingHttpHeaders = server.config.preview.headers ?? {};
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void): void => {
        if (req.method !== 'GET' || !servesIndex(req.url ?? '', req.headers.accept ?? '')) return next();
        const body: string = fillPageMeta(readBuiltIndex(), values);
        for (const [name, value] of Object.entries(headers)) if (value !== undefined) res.setHeader(name, value);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(body);
      });
    },
  };
}
