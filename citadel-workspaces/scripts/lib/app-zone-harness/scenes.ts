/**
 * Which SDK fixture the harness's zone runs, as fixtures.json declares it: what it is granted, how
 * much memory its manifest asks for and this device gives, and the agent its `net.host` reaches.
 * That agent is the run's `host.web`, answering as the real one does (kernel/apps/net): redirects
 * are handed back only to a request that asks, and an address the app may not reach is refused: one
 * that is no page of the run's, and one the request's grant does not list unless it is for any site.
 */
import type { InternalServiceRequest } from 'citadel-internal-service-wasm-client';
import type { Capability } from 'citadel-workspace-client-ts';
import fixtures from '../../../../apps/sdk-fixtures/fixtures.json';
import helloCanvasUrl from '../../../../apps/sdk-fixtures/wasm/hello-canvas.wasm?url';
import pixelsUrl from '../../../../apps/sdk-fixtures/wasm/pixels.wasm?url';
import hostileUrl from '../../../../apps/sdk-fixtures/wasm/pixels-hostile.wasm?url';
import redirectsUrl from '../../../../apps/sdk-fixtures/wasm/redirects.wasm?url';
import roomyUrl from '../../../../apps/sdk-fixtures/wasm/roomy.wasm?url';
import { memoryMaxPagesOn } from '@/lib/citadel-apps/host/memory-policy';
import type { AgentLink, AgentSession } from '@/lib/citadel-apps/runtime/agent-link';

export interface Scene {
  readonly wasmUrl: string;
  readonly granted: readonly Capability[];
  readonly hosts: readonly string[];
  /** The manifest's `limits.memory_pages`. */
  readonly memoryPages: number;
  /** What this device gives at most. */
  readonly devicePages: number;
  readonly agent: AgentLink;
  readonly session: AgentSession | null;
}

const COMPUTER: number = memoryMaxPagesOn({ touch: false, shortSidePx: 900, memoryGib: null });
const PHONE: number = memoryMaxPagesOn({ touch: true, shortSidePx: 390, memoryGib: null });
const MEMBER_CID: bigint = 7n;
const silent: AgentLink = { send: async () => undefined, listen: () => () => undefined, newRequestId: () => crypto.randomUUID() };

type FetchAsked = Extract<InternalServiceRequest, { AppFetch: unknown }>['AppFetch'];

interface Web {
  readonly rate: number;
  readonly pages: Readonly<Record<string, string | null>>;
}

function webAgent(web: Web): AgentLink {
  const listeners: Set<(message: unknown) => void> = new Set();
  let left: number = web.rate;
  const answer = (asked: FetchAsked): Record<string, unknown> => {
    const ids = { cid: MEMBER_CID, request_id: asked.request_id };
    const to: string | null | undefined = web.pages[asked.request.url];
    const granted: boolean = asked.grant.public || asked.grant.hosts.includes(new URL(asked.request.url).host);
    if (to === undefined || !granted) return { AppFetchFailure: { ...ids, refusal: { kind: 'Policy' } } };
    if (left === 0) return { AppFetchFailure: { ...ids, refusal: { kind: 'Limit', detail: 'Rate' } } };
    left--;
    if (to !== null && !asked.hand_back_redirects) throw new Error('the page lost the request to hand a redirect back');
    const headers = to === null ? [] : [{ name: 'location', value: to }];
    return { AppFetchResponse: { ...ids, status: to === null ? 200 : 302, headers, body: new Uint8Array(0), redirects: 0 } };
  };
  return {
    send: async (request: Record<string, unknown>): Promise<void> => {
      if (!('AppFetch' in request)) return;
      const message: Record<string, unknown> = answer(request.AppFetch as FetchAsked);
      setTimeout((): void => listeners.forEach((hear) => hear(message)), 0);
    },
    listen: (hear: (message: unknown) => void): (() => void) => {
      listeners.add(hear);
      return (): void => { listeners.delete(hear); };
    },
    newRequestId: () => crypto.randomUUID(),
  };
}

/** The fixture `name`, offline, on a computer, asking for the memory its run has. */
function fixture(name: 'hello-canvas' | 'pixels' | 'pixels-hostile' | 'roomy', wasmUrl: string): Scene {
  const run = fixtures.fixtures[name].run;
  return { wasmUrl, granted: run.granted as Capability[], hosts: [], memoryPages: run.host.max_memory_pages, devicePages: COMPUTER, agent: silent, session: null };
}

/** The host the redirects fixture is led to without having named it: a page there, for who may open it. */
const UNNAMED_PAGE: string = 'https://elsewhere.example/';

/** The redirects fixture, granted the hosts it names or any public web site. */
function walks(granted: readonly Capability[], hosts: readonly string[], opensPublicWeb: boolean): Scene {
  const host = fixtures.fixtures.redirects.run.host;
  const web: Web = { rate: host.web.rate, pages: { ...host.web.pages, [UNNAMED_PAGE]: null } };
  return {
    wasmUrl: redirectsUrl, granted, hosts, memoryPages: host.max_memory_pages, devicePages: COMPUTER,
    agent: webAgent(web), session: { cid: MEMBER_CID, handsBackRedirects: true, opensPublicWeb },
  };
}

export function sceneOf(mode: string): Scene {
  switch (mode) {
    case 'pixels': return fixture('pixels', pixelsUrl);
    case 'pixels-hostile': return fixture('pixels-hostile', hostileUrl);
    case 'roomy': return fixture('roomy', roomyUrl);
    case 'roomy-phone': return { ...fixture('roomy', roomyUrl), devicePages: PHONE };
    case 'redirects': return walks(['net.host', 'log'], ['api.acme.com'], true);
    case 'public-web': return walks(['net.host.public', 'log'], [], true);
    case 'public-web-older-agent': return walks(['net.host.public', 'log'], [], false);
    default: return fixture('hello-canvas', helloCanvasUrl);
  }
}
