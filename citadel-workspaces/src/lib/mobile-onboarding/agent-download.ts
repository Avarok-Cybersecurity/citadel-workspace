/**
 * The in-page agent's binary (~14.7 MB) as it downloads, for the first screen's "Starting Citadel…"
 * line on a phone (owner-approved 2026-12-14). Real bytes only: the agent's worker counts the body
 * as it streams in (in-page-agent.worker.ts, withByteProgress) and posts each count on a port the
 * page hands it when it creates the worker (make-in-page-agent.ts). Null until a count arrives;
 * the total is null when the response did not say its length (a compressed one, say).
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { formatBytes } from '@/lib/format-bytes';
import type { ByteProgress } from '@/lib/app-loading/load-stage';

/** The first message the page posts to a new agent worker: the port its download counts go to. */
export const AGENT_DOWNLOAD_PORT: string = 'citadel-agent-download-port';

export const agentDownload: ValueStore<ByteProgress | null> = createValueStore<ByteProgress | null>('agent-download', null);

export function isByteProgress(value: unknown): value is ByteProgress {
  if (typeof value !== 'object' || value === null) return false;
  const { loaded, total } = value as { loaded?: unknown; total?: unknown };
  return typeof loaded === 'number' && Number.isFinite(loaded) && loaded >= 0 && (total === null || (typeof total === 'number' && total > 0));
}

/** "4.2 MB of 14.7 MB", "4.2 MB downloaded" without a total, or null once it is all in or none is counted. */
export function agentDownloadText(p: ByteProgress | null): string | null {
  if (p === null) return null;
  if (p.total === null) return `${formatBytes(p.loaded)} downloaded`;
  if (p.loaded >= p.total) return null;
  return `${formatBytes(p.loaded)} of ${formatBytes(p.total)}`;
}
