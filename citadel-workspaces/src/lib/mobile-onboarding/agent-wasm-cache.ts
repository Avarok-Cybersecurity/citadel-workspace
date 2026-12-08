/**
 * The in-page agent's binary (14.7 MB) is kept for the next start, not precached at install.
 *
 * Precaching would put it in every install, phones included, before anyone has used it. Instead,
 * once the agent has started, its worker stores the binary in this cache, and the service worker
 * answers that URL from here first (vite.config.ts runtimeCaching), so a reload -- offline
 * included -- starts the agent without the network. The worker stores it itself because on a first
 * visit no service worker controls the page yet; the bytes come from the HTTP cache then.
 *
 * The URL is content-hashed, so the precached glue of one build names exactly its own binary: no
 * page can pair glue and binary from different builds. One generation is kept.
 */
export const IN_PAGE_AGENT_WASM_CACHE: string = 'in-page-agent-wasm';

/** The built binary's path (dist/assets, hashed). A development server's path never matches. */
export const IN_PAGE_AGENT_WASM_PATH: RegExp = /\/assets\/citadel_internal_service_wasm_agent_bg-[A-Za-z0-9_-]+\.wasm$/;

interface AgentWasmCache {
  match(url: string): Promise<unknown>;
  add(url: string): Promise<void>;
  keys(): Promise<ReadonlyArray<{ url: string }>>;
  /** Whether it was there is not read: pruned here or by another start, it is gone either way. */
  delete(request: { url: string }): Promise<unknown>;
}

/** The subset of `CacheStorage` this needs. */
export interface AgentWasmCaches {
  open(name: string): Promise<AgentWasmCache>;
}

export async function keepAgentWasm(caches: AgentWasmCaches, url: string): Promise<void> {
  if (!IN_PAGE_AGENT_WASM_PATH.test(new URL(url).pathname)) return;
  const cache: AgentWasmCache = await caches.open(IN_PAGE_AGENT_WASM_CACHE);
  if ((await cache.match(url)) === undefined) await cache.add(url);
  for (const request of await cache.keys()) {
    if (request.url !== url) await cache.delete(request);
  }
}
