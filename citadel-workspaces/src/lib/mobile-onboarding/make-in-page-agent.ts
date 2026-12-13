/**
 * Makes the in-page agent (in-page-agent.ts) bound to this browser: its Worker, RTCPeerConnection,
 * MessageChannel and storage. Loaded only when the worker is first chosen (provide-in-page-agent.ts),
 * so the library's in-page agent, its store probe and handover stay off the landing path.
 */
import { browserNetworkSignals, createInPageAgent, type InPageAgent, type InPageAgentSettings, type NetworkSignalSurfaces, type WorkerLike } from 'citadel-internal-service-wasm-client';
import { inPageAgentSettings, type InPageAgentBrowser } from './in-page-agent';

type PageHost = NonNullable<InPageAgentSettings['rtcPageHost']>;

export function makeInPageAgent(): Promise<InPageAgent> {
  return createInPageAgent(inPageAgentSettings(inPageAgentBrowser()));
}

/** This browser's objects for an in-page agent: also the consent pop-up's (src/oauth-popup/consent-agent.ts). */
export function inPageAgentBrowser(): InPageAgentBrowser {
  return {
    // The options must be a static literal: Vite parses them at build time to bundle the worker.
    // Cast: WorkerLike and the bridge port declare `onmessage` as a property taking `{ data }`, so
    // under strictFunctionTypes the DOM's Worker and MessagePort (whose handlers take a full
    // MessageEvent) do not fit them, though the transport only ever reads `data`. A typing fix
    // in the agent's typescript-client (method syntax) would let both go uncast.
    createWorker: (): WorkerLike => new Worker(new URL('./in-page-agent.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
    rtcPageHost: {
      createPeerConnection: (config: Parameters<PageHost['createPeerConnection']>[0]): ReturnType<PageHost['createPeerConnection']> => new RTCPeerConnection(config),
      createMessageChannel: (): ReturnType<PageHost['createMessageChannel']> => new MessageChannel() as unknown as ReturnType<PageHost['createMessageChannel']>,
    },
    // A worker cannot watch the network; what this page hears is forwarded to the agent instead.
    networkSignals: browserNetworkSignals({ window, document, connection: (navigator as Navigator & { connection?: NetworkSignalSurfaces['connection'] }).connection }),
    browser: { storage: navigator.storage, indexedDb: globalThis.indexedDB },
  };
}
