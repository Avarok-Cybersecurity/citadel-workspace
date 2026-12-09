/**
 * The Cache API is not in jsdom, so the store is a Map behind the four calls keepAgentWasm makes;
 * its own logic -- which URL, when to fetch, what to prune -- runs unmocked.
 */
import { describe, expect, it } from 'vitest';
import { IN_PAGE_AGENT_WASM_CACHE, keepAgentWasm, type AgentWasmCaches } from '../agent-wasm-cache';

const NOW: string = 'https://work.avarok.net/assets/citadel_internal_service_wasm_agent_bg-NEW123.wasm';
const OLD: string = 'https://work.avarok.net/assets/citadel_internal_service_wasm_agent_bg-OLD456.wasm';

type MemoryCaches = AgentWasmCaches & { held: Set<string>; fetched: string[]; opened: string[] };
type Opened = Awaited<ReturnType<AgentWasmCaches['open']>>;

function memoryCaches(initial: string[]): MemoryCaches {
  const held: Set<string> = new Set(initial);
  const fetched: string[] = [];
  const opened: string[] = [];
  return {
    held, fetched, opened,
    open: async (name: string): Promise<Opened> => {
      opened.push(name);
      return {
        match: async (url: string): Promise<unknown> => (held.has(url) ? {} : undefined),
        add: async (url: string): Promise<void> => { fetched.push(url); held.add(url); },
        keys: async (): Promise<{ url: string }[]> => [...held].map((url: string) => ({ url })),
        delete: async (request: { url: string }): Promise<boolean> => held.delete(request.url),
      };
    },
  };
}

describe('the in-page agent binary is kept for the next start, offline included', () => {
  it('stores this build\'s binary after a start, in the cache the service worker serves from', async () => {
    const caches: MemoryCaches = memoryCaches([]);
    await keepAgentWasm(caches, NOW);
    expect(caches.opened).toEqual([IN_PAGE_AGENT_WASM_CACHE]);
    expect([...caches.held]).toEqual([NOW]);
  });

  it('does not fetch it again when it is already kept', async () => {
    const caches: MemoryCaches = memoryCaches([NOW]);
    await keepAgentWasm(caches, NOW);
    expect(caches.fetched).toEqual([]);
  });

  it('keeps one generation: an older binary goes', async () => {
    const caches: MemoryCaches = memoryCaches([OLD]);
    await keepAgentWasm(caches, NOW);
    expect([...caches.held]).toEqual([NOW]);
  });

  it('leaves a development build alone: its binary is not a hashed asset', async () => {
    const caches: MemoryCaches = memoryCaches([]);
    await keepAgentWasm(caches, 'http://127.0.0.1:5291/@fs/x/agent-pkg/citadel_internal_service_wasm_agent_bg.wasm');
    expect(caches.opened).toEqual([]);
  });
});
