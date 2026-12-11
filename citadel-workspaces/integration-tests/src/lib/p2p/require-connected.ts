import type { Page } from 'playwright';
import { waitForP2PReady } from '../messaging.js';
import { p2pNeverConnected, type P2PReadiness } from '../p2p-connectivity-verdict.js';

export interface P2PSide {
  readonly page: Page;
  readonly user: string;
  readonly peer: string;
}

/**
 * Wait for each side's link to its peer, `timeoutMs` per side, and throw naming every side
 * that never connected. A step that needs the link must not run without it.
 */
export async function requireP2PConnected(sides: readonly P2PSide[], timeoutMs: number): Promise<void> {
  const readiness: P2PReadiness[] = [];
  for (const side of sides) {
    const ready: boolean = await waitForP2PReady(side.page, side.user, side.peer, timeoutMs);
    readiness.push({ user: side.user, peer: side.peer, ready });
  }
  const failure: string | null = p2pNeverConnected(readiness);
  if (failure !== null) throw new Error(failure);
  console.log('  P2P connected: ' + readiness.map((r: P2PReadiness) => `${r.user} -> ${r.peer}`).join(', '));
}
