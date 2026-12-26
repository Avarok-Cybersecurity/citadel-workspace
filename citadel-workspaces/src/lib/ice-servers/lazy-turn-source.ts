/**
 * The relay lookup, loaded on the first PeerConnect instead of with the app.
 *
 * The websocket service is on the landing page's critical path and the relay
 * cache is not needed until a peer connection opens, so the service holds only
 * this wrapper. A failed chunk load is not a failed connect: it answers null
 * (connect without a relay) and is retried on the next call.
 */
import { warnLog } from '@/lib/debug-config';
import type { PeerTurnConfig } from 'citadel-workspace-client-ts';
import type { TurnSource } from './peer-connect-turn';
import type { RelayLookupRecorder } from './relay-lookups';

/** `record` hears a lookup that could not even load, so the dialog can say so. */
export function lazyTurnSource(load: () => Promise<TurnSource>, record: RelayLookupRecorder): TurnSource {
  let loading: Promise<TurnSource> | null = null;
  return async (cid: bigint): Promise<PeerTurnConfig | null> => {
    loading ??= load();
    let source: TurnSource;
    try {
      source = await loading;
    } catch (error: unknown) {
      loading = null;
      warnLog('IceServers', 'relay lookup did not load', error);
      record(cid, { kind: 'unreachable', cause: 'error', reason: 'the relay lookup did not load', atMs: Date.now() });
      return null;
    }
    return source(cid);
  };
}
