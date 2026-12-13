/**
 * Does the installed agent answer over WebTransport with one of these certificate hashes? One
 * session is opened, waited on until ready or the bound, and closed (CONTRACT: loopback
 * WebTransport v1). The client then opens its own (loopback-webtransport.ts).
 *
 * The browser's gate is read as loopback-probe.ts reads it, for the same reasons: Chrome's
 * `loopback-network` permission covers WebTransport to 127.0.0.1 too (measured on Chrome 158), so
 * a `prompt` reading with `wait-to-be-asked` dials nothing, and a failure under `denied` is the
 * browser in the way rather than silence. Safari and Firefox have no such permission (`unknown`).
 *
 * A stale hash and an absent agent fail alike here: WebTransport reports neither in a way script
 * can tell apart. Which of the two it was is decided from what the page knows (installed-agent-
 * evidence.ts), never from this result.
 */
import { readLoopbackAccess, type LoopbackAccessReading, type LoopbackDialLedger } from '@/lib/loopback-permission';
import type { LoopbackAttempt } from './loopback-probe';

/** The part of a WebTransport session the probe uses. */
export interface ProbeSession {
  readonly ready: Promise<unknown>;
  close(): void;
}

export interface WtProbeDeps {
  readonly permissions: Permissions | undefined;
  readonly url: string;
  readonly hashes: readonly string[];
  readonly open: (url: string, hashes: readonly string[]) => ProbeSession;
  readonly timeoutMs: number;
  readonly dials: LoopbackDialLedger;
  readonly whilePrompting: 'dial' | 'wait-to-be-asked';
}

export async function probeWebTransportAgent(deps: WtProbeDeps): Promise<LoopbackAttempt> {
  if (!Number.isFinite(deps.timeoutMs) || deps.timeoutMs <= 0) {
    throw new Error(`the WebTransport probe needs a positive, finite timeoutMs (got ${deps.timeoutMs})`);
  }
  // Nothing to pin is nothing to dial: no prompt is raised for an attempt that cannot succeed.
  if (deps.hashes.length === 0) return 'silent';
  const access: LoopbackAccessReading = await readLoopbackAccess(deps.permissions);
  if (access.state === 'prompt' && deps.whilePrompting === 'wait-to-be-asked') return 'permission-not-asked';
  const unanswered: 'silent' | 'blocked-by-browser' = access.state === 'denied' ? 'blocked-by-browser' : 'silent';

  let session: ProbeSession;
  try {
    deps.dials.dialled(access.state);
    session = deps.open(deps.url, deps.hashes);
  } catch {
    // The constructor refused (no WebTransport, a CSP block, a malformed hash): nothing answers.
    return unanswered;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound: Promise<'late'> = new Promise((resolve) => { timer = setTimeout(() => resolve('late'), deps.timeoutMs); });
  const outcome: 'ready' | 'failed' | 'late' = await Promise.race([
    session.ready.then((): 'ready' => 'ready', (): 'failed' => 'failed'),
    bound,
  ]);
  clearTimeout(timer);
  try { session.close(); } catch { /* already closed: nothing to release */ }
  return outcome === 'ready' ? 'answers' : unanswered;
}
