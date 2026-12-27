/** The new worker's count of its download, as public/precache-progress-sw.js posts it. */
import type { UpdateBytes } from './update-progress';

export const PRECACHE_PROGRESS_MESSAGE: string = 'CITADEL_PRECACHE_PROGRESS';
/** Asked of an installing worker: its count so far, which it posted before anyone listened. */
export const PRECACHE_PROGRESS_QUERY: string = 'CITADEL_PRECACHE_PROGRESS_QUERY';

/** `data` as a count, or null for any other message. */
export function readCount(data: unknown): UpdateBytes | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, received, total } = data as { type?: unknown; received?: unknown; total?: unknown };
  return type === PRECACHE_PROGRESS_MESSAGE && typeof received === 'number' && typeof total === 'number' ? { received, total } : null;
}
