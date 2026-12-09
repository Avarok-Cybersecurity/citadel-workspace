/**
 * Whether the installed agent's changes are being copied back into this browser
 * (installed-agent-handover.ts): its own state, apart from transport readiness, which says only
 * whether requests can go out. A mirror that failed leaves the page working; what it risks is that
 * the browser, taking over if the installed agent stops, would miss what the failed mirrors carried.
 */
import type { MirrorResult } from 'citadel-internal-service-wasm-client';
import { notifyEach } from '@/lib/notify-listeners';

export type MirrorStatus =
  /** No installed agent is this page's writer, or the transport is changing. */
  | { readonly kind: 'idle' }
  /** The last mirror landed. */
  | { readonly kind: 'copying' }
  /** The last mirror failed; the next tries again. */
  | { readonly kind: 'not-copying'; readonly error: unknown };

export interface MirrorStatusSource {
  get(): MirrorStatus;
  subscribe(listener: () => void): () => void;
  report(result: MirrorResult): void;
  stopped(): void;
}

const IDLE: MirrorStatus = { kind: 'idle' };
const COPYING: MirrorStatus = { kind: 'copying' };

export function createMirrorStatus(): MirrorStatusSource {
  let state: MirrorStatus = IDLE;
  const listeners: Set<() => void> = new Set<() => void>();
  const enter = (next: MirrorStatus): void => {
    if (next === state) return;
    state = next;
    notifyEach(listeners, 'mirror-status');
  };
  return {
    get: (): MirrorStatus => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
    report: (result: MirrorResult): void => enter('lease' in result ? COPYING : { kind: 'not-copying', error: result.error }),
    stopped: (): void => enter(IDLE),
  };
}

/** This page's: written by the handover's mirror schedule (websocket/installed-agent-handover-wiring.ts). */
export const mirrorStatus: MirrorStatusSource = createMirrorStatus();
