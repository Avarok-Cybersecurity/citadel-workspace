// The page's own way of choosing a transport, as released: its candidates, its order, its stored
// hashes and its time limits. Only the agent's port is this run's.
import { candidatesOf } from '@/lib/mobile-onboarding/page-loopback';
import { runCandidates } from '@/lib/mobile-onboarding/transport-candidates';
import { rememberAnnouncement } from '@/lib/loopback-wt/hash-store';
import { indexedDbHashRecord } from '@/lib/loopback-wt/idb-hash-store';
import type { AgentEndpoint } from '@/lib/websocket-service/resolve-url';

async function reach(port: number, hash: string): Promise<Record<string, unknown>> {
  await rememberAnnouncement(indexedDbHashRecord(window.indexedDB), port, [hash], Date.now());
  const endpoints: AgentEndpoint[] = [
    { id: 'installed-agent-wt', kind: 'webtransport', url: `https://127.0.0.1:${port}/citadel-agent/v1`, port },
    { id: 'installed-agent-bridge', kind: 'websocket', url: `wss://local.avarok.net:${port}` },
  ] as AgentEndpoint[];
  const start: number = performance.now();
  const run = await runCandidates(candidatesOf(endpoints, 'dial'), 'loopback');
  const chosenAfterMs: number = Math.round(performance.now() - start);
  const config = await run.winner?.config();
  if (config?.kind !== 'loopback-websocket') return { winner: run.winner?.id ?? null, installed: run.installed, chosenAfterMs };
  const first: string = await new Promise((resolve) => {
    const s = new WebSocket(config.url);
    s.onmessage = (): void => resolve('greeted');
    s.onclose = (e: CloseEvent): void => resolve(`closed ${e.code}`);
  });
  return { winner: run.winner?.id, installed: run.installed, chosenAfterMs, first };
}
(window as unknown as { reach: typeof reach }).reach = reach;
