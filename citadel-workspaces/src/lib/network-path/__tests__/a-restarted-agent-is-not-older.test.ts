import { describe, expect, it, vi } from 'vitest';
import { NetworkPathStore } from '../store';
import { sampleTopology } from '@/test/network-topology-sample';

// Found live: the agent numbers its maps from 1 each time it starts, and the page dropped every
// map numbered at or below the last one it had seen, so after a restart the window froze on the
// old agent's last map. A map is ordered by `seq` only within the agent run that wrote it.
const fresh = (): NetworkPathStore => new NetworkPathStore(vi.fn());
const BEFORE: bigint = 1n;
const AFTER: bigint = 2n;

describe('a restarted agent', () => {
  it("is not older: its first map replaces the last one of the agent it replaced", () => {
    const store: NetworkPathStore = fresh();
    store.ingestTopology(1n, sampleTopology(50n, 500, undefined, { agentInstance: BEFORE }));
    store.ingestTopology(1n, sampleTopology(1n, 600, undefined, { agentInstance: AFTER }));
    expect(store.get(1n).graph?.timestamp).toBe(600);
    expect(store.get(1n).graph?.agentInstance).toBe(AFTER);
  });

  it('then orders its own maps by seq again', () => {
    const store: NetworkPathStore = fresh();
    store.ingestTopology(1n, sampleTopology(50n, 500, undefined, { agentInstance: BEFORE }));
    store.ingestTopology(1n, sampleTopology(2n, 600, undefined, { agentInstance: AFTER }));
    store.ingestTopology(1n, sampleTopology(1n, 700, undefined, { agentInstance: AFTER }));
    expect(store.get(1n).graph?.timestamp).toBe(600);
  });

  it('still drops a stale map of the same run', () => {
    const store: NetworkPathStore = fresh();
    store.ingestTopology(1n, sampleTopology(50n, 500, undefined, { agentInstance: BEFORE }));
    store.ingestTopology(1n, sampleTopology(49n, 600, undefined, { agentInstance: BEFORE }));
    expect(store.get(1n).graph?.timestamp).toBe(500);
  });
});
