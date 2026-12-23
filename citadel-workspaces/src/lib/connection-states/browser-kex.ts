/**
 * Whether this browser makes post-quantum TLS connections.
 *
 * The installed agent's loopback admits the hybrid ML-KEM key exchange alone, with no classical
 * fallback (docs/plans/aws-lc-rs.md, owner decision 2026-12-22), so a browser without it cannot
 * reach the agent at all; the connection dialog then tells its user to update the browser instead
 * of to open an agent that is already running. The page is served through Cloudflare, whose
 * `/cdn-cgi/trace` names the key exchange this browser's connection to it agreed (`kex=`).
 *
 * Pure over its port (SBIO): the fetch is browser-kex-device.ts.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

/** `unknown` until the trace has been read, and where there is none (a page not behind Cloudflare). */
export type BrowserKex = 'unknown' | 'post-quantum' | 'classical';

export const browserKex: ValueStore<BrowserKex> = createValueStore<BrowserKex>('browser-kex', 'unknown');

/** What a `/cdn-cgi/trace` body says of the key exchange; a body without `kex=` says nothing. */
export function kexOfTrace(trace: string): BrowserKex {
  const line: string | undefined = trace.split('\n').find((l: string): boolean => l.startsWith('kex='));
  if (line === undefined) return 'unknown';
  const group: string = line.slice('kex='.length).trim();
  if (group === '') return 'unknown';
  return /MLKEM/i.test(group) ? 'post-quantum' : 'classical';
}

export interface BrowserKexPorts {
  /** The trace's body, or null where the page has none. */
  readTrace: () => Promise<string | null>;
  report: (what: string, error: unknown) => void;
}

/** Reads the trace once per page; later calls return the first read. */
export function probeOnce(ports: BrowserKexPorts, store: ValueStore<BrowserKex>): () => Promise<void> {
  let probe: Promise<void> | null = null;
  return (): Promise<void> => {
    probe ??= (async (): Promise<void> => {
      try {
        const trace: string | null = await ports.readTrace();
        if (trace !== null) store.set(kexOfTrace(trace));
      } catch (error: unknown) {
        ports.report('could not read which key exchange this browser agreed', error);
      }
    })();
    return probe;
  };
}
