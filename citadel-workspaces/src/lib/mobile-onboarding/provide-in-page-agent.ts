/**
 * Registers the in-page agent with onboarding's seam. Called once at start-up (main.tsx). Nothing
 * is loaded or made until the worker is chosen: make-in-page-agent.ts comes in then, and
 * `createInPageAgent` probes storage when first asked.
 */
import type { InPageAgent } from 'citadel-internal-service-wasm-client';
import { inPageAgentSource } from './in-page-agent';
import { provideMobileSeam } from './lane-seams';

export function provideInPageAgent(): void {
  provideMobileSeam('inPageAgent', inPageAgentSource(
    (): Promise<InPageAgent> => import('./make-in-page-agent').then((m: typeof import('./make-in-page-agent')): Promise<InPageAgent> => m.makeInPageAgent()),
  ));
}
