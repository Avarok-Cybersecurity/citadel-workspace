/**
 * The session's network as a page that shows live figures needs it: the graph and choices the store
 * holds, asked for again every two seconds while the page is on screen (the agent sends a snapshot
 * by itself only when the network's shape changes, not when a counter moves), the byte counters
 * those answers carried, and whether the agent has stopped answering.
 */
import { useEffect, useState } from 'react';
import { warnLog } from '@/lib/debug-config';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import { useSessionNetwork } from '@/lib/network-path/session-network';
import type { SessionNetwork } from '@/lib/network-path/store';
import { withRate, withSample, type RateAt, type TrafficSample, type TrafficSamples } from '@/lib/network-path/traffic';

export const REFRESH_EVERY_MS: number = 2_000;
/** Five asks unanswered: past any one slow answer. */
export const STALE_AFTER_MS: number = 10_000;

interface Seen { samples: readonly TrafficSample[]; history: readonly RateAt[] }

export interface LiveNetwork extends SessionNetwork {
  samples: TrafficSamples;
  /** The session's rates over the last minute, oldest first; empty from an agent that counts nothing. */
  history: readonly RateAt[];
  /** The last snapshot is too old to call its figures current. */
  stale: boolean;
}

function useRefreshing(agent: NetworkPathAgent, cid: bigint): void {
  useEffect((): (() => void) => {
    const stop: () => void = agent.follow(cid);
    let asking: boolean = false;
    let said: boolean = false;
    const timer: ReturnType<typeof setInterval> = setInterval((): void => {
      if (asking || document.hidden) return;
      asking = true;
      agent.refresh(cid)
        .then((): void => { said = false; })
        // Said once an outage, not every two seconds; the page says its map is old.
        .catch((error: unknown): void => { if (!said) warnLog('NetworkPath', 'the network map could not be asked for again', error); said = true; })
        .finally((): void => { asking = false; });
    }, REFRESH_EVERY_MS);
    return (): void => { stop(); clearInterval(timer); };
  }, [agent, cid]);
}

function useStale(timestamp: number | null): boolean {
  const [stale, setStale] = useState<boolean>(false);
  useEffect((): (() => void) | undefined => {
    if (timestamp === null) return undefined;
    const left: number = timestamp + STALE_AFTER_MS - Date.now();
    setStale(left <= 0);
    if (left <= 0) return undefined;
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setStale(true), left);
    return (): void => clearTimeout(timer);
  }, [timestamp]);
  return stale;
}

/** `cid` must not change while mounted: the samples are one session's (key the caller by it). */
export function useLiveNetwork(agent: NetworkPathAgent, cid: bigint): LiveNetwork {
  const { graph, choices } = useSessionNetwork(cid);
  const [seen, setSeen] = useState<Seen>({ samples: [], history: [] });
  useRefreshing(agent, cid);
  useEffect((): void => {
    if (graph === null) return;
    setSeen((s: Seen): Seen => {
      const samples: readonly TrafficSample[] = withSample(s.samples, graph);
      return { samples, history: withRate(s.history, graph, samples) };
    });
  }, [graph]);
  const stale: boolean = useStale(graph?.timestamp ?? null);
  return { graph, choices, samples: stale ? null : seen.samples, history: stale ? [] : seen.history, stale };
}
