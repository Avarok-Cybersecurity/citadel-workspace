/**
 * Registers the in-page agent (in-page-agent.ts) with onboarding's seam, bound to this browser:
 * its Worker, RTCPeerConnection and MessageChannel. Called once at start-up (main.tsx). A computer
 * is given the provision too and never uses it (transport-choice.ts).
 */
import type { WorkerLike } from 'citadel-internal-service-wasm-client';
import { inPageAgentProvision } from './in-page-agent';
import { provideMobileSeam, type RtcPageHost } from './lane-seams';

type PageHost = NonNullable<RtcPageHost>;

export function provideInPageAgent(): void {
  provideMobileSeam('inPageAgent', inPageAgentProvision({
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
  }));
}
