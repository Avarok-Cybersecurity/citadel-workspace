/**
 * Resolve the WebSocket URL used to reach the local Citadel agent.
 *
 * The agent (citadel-internal-service) is a NATIVE process - it holds the ratchet keys, does the
 * crypto, and speaks the Citadel protocol over TCP/QUIC, none of which a browser can do. So the
 * browser always talks to it over a WebSocket, and this is the single place that decides where.
 *
 * The default is a SAME-ORIGIN `/ws` path, derived from the page's own location. That matters for
 * two reasons:
 *
 *  1. The production Content-Security-Policy is `connect-src 'self'`. A WebSocket to
 *     `ws://localhost:12345` from a page served on :8080 is a DIFFERENT origin, so the browser
 *     blocks it outright. Serving the socket from the same origin (behind an nginx `/ws` proxy)
 *     is what lets the strict CSP stay strict.
 *  2. Baking an absolute URL in at build time (the old `VITE_WS_URL`-or-localhost behaviour)
 *     produces one image per environment, which cannot be distributed from a registry. Deriving
 *     it at runtime means a single image works locally, behind a tunnel, or in a desktop shell.
 *
 * Kept as a pure function - it takes the location rather than reaching for `window` - so the
 * precedence rules can be tested without a DOM, and so nothing here explodes if the module is
 * loaded outside a browser (SSR, a plain-node test runner).
 */
export interface UrlLocation {
  /** e.g. `https:` or `http:` */
  protocol: string;
  /** host WITH port, e.g. `localhost:8080` */
  host: string;
}

/**
 * Thrown when the URL has to be derived from the page but there is no page - i.e. the service was
 * constructed outside a browser and no explicit URL was given. Failing loudly beats inventing a
 * plausible `localhost` default, which would surface much later as an opaque connection failure.
 */
export class MissingWebsocketLocationError extends Error {
  constructor() {
    super(
      'Cannot resolve the agent WebSocket URL: nothing was configured explicitly and there is no ' +
        'page location to derive one from (not running in a browser). Pass `websocketUrl` when ' +
        'constructing the service outside a browser.',
    );
    this.name = 'MissingWebsocketLocationError';
  }
}

/** The HTTP origin a websocket URL shares with a page: `wss://h` and `https://h` are same-origin. */
function websocketOrigin(url: URL): string {
  const protocol: string =
    url.protocol === 'wss:' ? 'https:' : url.protocol === 'ws:' ? 'http:' : url.protocol;
  return `${protocol}//${url.host}`;
}

/** Inverse of the above, for display: name the scheme the browser will actually dial. */
function httpToWebsocketScheme(protocol: string): string {
  return protocol === 'https:' ? 'wss:' : protocol === 'http:' ? 'ws:' : protocol;
}

/**
 * An off-origin override cannot work in a browser: `connect-src 'self'` blocks it, and the failure
 * arrives as an opaque connection error that says nothing about CSP. We still honour the value -
 * an embedder outside a browser (a desktop shell) has no CSP and is entitled to it - but we say so
 * loudly, because the alternative is a silent dead end that looks like a broken agent.
 */
function warnIfOffOrigin(candidate: string, location: UrlLocation | undefined): void {
  if (!location) return;

  const pageOrigin: string = `${location.protocol}//${location.host}`;

  // Resolve against the page, exactly as the browser will. Parsing without a base and treating
  // every failure as "relative, therefore same-origin" would wave through a PROTOCOL-RELATIVE
  // override: `//elsewhere.example/ws` has no parseable scheme on its own, but the browser
  // resolves it against the page's scheme to a genuinely off-origin URL - which CSP then blocks,
  // silently, with the warning suppressed. Resolving here means only truly same-origin values
  // (`/ws`) come out same-origin.
  let parsed: URL;
  try {
    parsed = new URL(candidate, pageOrigin);
  } catch {
    return; // Unparseable even with a base; nothing useful to say about it.
  }

  if (websocketOrigin(parsed) === pageOrigin) return;

  // Log the ORIGIN ONLY - never the raw candidate, and not the path either. A websocket URL is a
  // plausible place for an embedder to park a credential, and it can hide in any component:
  // `?access_token=…`, userinfo in the authority, or a path segment (`/ws/token/SECRET`). Console
  // output is routinely swept up by log collectors. The origin is the entire content of the
  // complaint - it is what CSP compares - so nothing downstream of it is worth the risk.
  //
  // Report the WEBSOCKET scheme, not the resolved HTTP one. A protocol-relative candidate
  // (`//host/ws`) resolves against the page, so `parsed.protocol` reads `http(s):` - but the
  // browser will attempt `ws(s):`. Printing the http form would name a URL nobody ever requested.
  const safeUrl: string = `${httpToWebsocketScheme(parsed.protocol)}//${parsed.host}`;
  console.warn(
    `[websocket] Configured agent URL (${safeUrl}) is not same-origin with the page ` +
      `(${pageOrigin}). The Content-Security-Policy is \`connect-src 'self'\`, so the browser will ` +
      `BLOCK this connection. Reach the agent through the same-origin /ws proxy instead.`,
  );
}

/** The `<meta>` the hosting nginx fills in with the visitor's own agent origin, if it has one. */
export const LOOPBACK_AGENT_META: string = 'citadel-loopback-agent';

/**
 * Exactly `https://127.0.0.1:<port>`: the installed agent's WebTransport listener on UDP loopback
 * (CONTRACT: loopback WebTransport v1). No path, no query, no userinfo, no other host. Anything
 * else is ignored. The IP literal, because the agent's certificate is self-signed and pinned by
 * hash: no name is involved, and the agent refuses any other authority.
 */
const LOOPBACK_ORIGIN_SHAPE: RegExp = /^https:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/;

/** The path the agent serves its WebTransport sessions on (CONTRACT v1). */
export const AGENT_WT_PATH: string = '/citadel-agent/v1';

/** One way an installed agent may answer, named for logs (transport-candidates.ts). */
export type AgentEndpoint =
  | { readonly id: string; readonly kind: 'websocket'; readonly url: string }
  | { readonly id: 'installed-agent-wt'; readonly kind: 'webtransport'; readonly port: number; readonly url: string };

/** The WebTransport port of a published loopback origin, or null when it is not one. */
export function loopbackWtPort(origin: string | undefined): number | null {
  const m: RegExpExecArray | null = LOOPBACK_ORIGIN_SHAPE.exec((origin ?? '').trim());
  if (m === null) return null;
  const port: number = Number(m[1]);
  return port <= 65_535 ? port : null;
}

export function webTransportEndpoint(port: number): Extract<AgentEndpoint, { kind: 'webtransport' }> {
  return { id: 'installed-agent-wt', kind: 'webtransport', port, url: `https://127.0.0.1:${port}${AGENT_WT_PATH}` };
}

/** True for the hosts a browser treats as the visitor's own machine. */
export function isLoopbackHost(hostWithPort: string): boolean {
  const host: string = hostWithPort.replace(/:[0-9]+$/, '').toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
}

/** Read the published loopback agent origin from the page, or `undefined` when none is set. */
export function readLoopbackAgentOrigin(
  doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null },
): string | undefined {
  const content: string | null | undefined = doc
    .querySelector(`meta[name="${LOOPBACK_AGENT_META}"]`)
    ?.getAttribute('content');
  const trimmed: string = (content ?? '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveWebsocketUrl(
  /** Programmatic override. Highest precedence; used by tests and embedders. */
  configuredUrl: string | undefined,
  /** Build-time override (`VITE_WS_URL`). Retained so an existing hosted deployment that bakes a
   *  same-origin `wss://host/ws` keeps working unchanged. Off-origin values are blocked by CSP. */
  buildTimeUrl: string | undefined,
  /** The page's location; `undefined` outside a browser, where an override is then required. */
  location: UrlLocation | undefined,
): string {
  const override: string | undefined = configuredUrl || buildTimeUrl;
  if (override) {
    warnIfOffOrigin(override, location);
    return override;
  }

  if (!location) throw new MissingWebsocketLocationError();

  // Follow the page's scheme: a page served over TLS must not open an insecure socket (browsers
  // block the mixed content), and a plain-http page cannot complete a `wss` handshake.
  const scheme: "wss" | "ws" = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}/ws`;
}

/**
 * Every way this page tries to reach an installed agent, in order.
 *
 * A HOSTED page (not itself on loopback) with a published loopback origin reaches the visitor's
 * OWN agent over WebTransport to `https://127.0.0.1:<port>` (`loopbackAgentOrigin`), then each of
 * `bridge` (the BRIDGE's wss address, loopback-bridge.ts) for agents released before WebTransport.
 * A hosted page cannot use its own origin: the public stack keeps the `/ws` proxy off, because one
 * shared agent would hold every user's ratchet keys.
 *
 * Otherwise the one WebSocket `resolveWebsocketUrl` gives: an override, or the same-origin `/ws`
 * proxy a locally served page (127.0.0.1:8080, the dev stack) reaches its agent through.
 */
export function resolveAgentEndpoints(
  configuredUrl: string | undefined,
  buildTimeUrl: string | undefined,
  location: UrlLocation | undefined,
  loopbackAgentOrigin: string | undefined,
  bridge: readonly AgentEndpoint[],
): readonly AgentEndpoint[] {
  const port: number | null = loopbackWtPort(loopbackAgentOrigin);
  const override: boolean = Boolean(configuredUrl || buildTimeUrl);
  if (!override && location !== undefined && port !== null && !isLoopbackHost(location.host)) {
    return [webTransportEndpoint(port), ...bridge];
  }
  return [{ id: 'installed-agent', kind: 'websocket', url: resolveWebsocketUrl(configuredUrl, buildTimeUrl, location) }];
}
