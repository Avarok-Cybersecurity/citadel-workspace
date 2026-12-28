/**
 * What an agent's refusal is about, read off the error itself: the client library's error class is
 * not loaded where a notice is drawn. Pure.
 */
import type { HandoverRefusalDetail } from 'citadel-internal-service-wasm-client';

export function refusedAs(error: unknown, detail: HandoverRefusalDetail): boolean {
  return typeof error === 'object' && error !== null && 'detail' in error && error.detail === detail;
}
