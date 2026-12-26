/**
 * Outbound Queue Types
 *
 * Type definitions and type guards for the outbound message queue.
 */
import type { VpnSupport } from 'citadel-internal-service-wasm-client';

export interface QueuedMessage {
  requestId: string;
  payload: unknown;
  instanceId: string;
  timestamp: number;
  retryCount: number;
  timeoutId?: ReturnType<typeof setTimeout>;
}

/**
 * Known proxy response data shapes.
 * When adding new proxy operations that return data, add their shape here.
 */
export type ProxyResponseData =
  | { supervisesP2p: boolean; stagesUploads: boolean; nativePicker: boolean; takesConsole: boolean; servesApps: boolean; notesToSelf: boolean; linkPreviews: boolean; vpn: VpnSupport | null; noticesHeard: boolean; appNotices: boolean }  // what the leader's agent said it supervises, stages, offers and takes
  | { code: 'agent-not-connected' } // the leader has no agent socket to answer from (agent-not-connected.ts)
  | { success: boolean }           // generic operation result
  | Record<string, unknown>;       // fallback for other operations

export interface AckResult {
  status: 'processed' | 'error';
  error?: string;
  data?: ProxyResponseData;
}
