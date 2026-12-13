// Bundled into the harness page: the production WebTransport transport (typescript-client) and
// the UI's IndexedDB hash store, driven from Playwright via window.__wt. The WASM client is
// stood in for by `bindings`, which only attaches to the frame port the transport hands it.
import { createLoopbackWebTransport, openBrowserWebTransport } from '../../../../citadel-internal-service/typescript-client/src/transport/loopback-webtransport';
import type { AgentFramePort, AgentTransport } from '../../../../citadel-internal-service/typescript-client/src/transport/agent-transport';
import { indexedDbHashRecord } from '../../../../citadel-workspaces/src/lib/loopback-wt/idb-hash-store';
import { rememberAnnouncement, storedHashesFor } from '../../../../citadel-workspaces/src/lib/loopback-wt/hash-store';

const record = indexedDbHashRecord(indexedDB);
const frames: string[] = [];
const announcements: string[][] = [];
let transport: AgentTransport | null = null;
let closedWith: string | null = null;
const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (e) => violations.push(`${e.violatedDirective} ${e.blockedURI}`));

async function connect(port: number, hashes: string[] | 'stored'): Promise<string> {
  frames.length = 0; announcements.length = 0; closedWith = null;
  transport = createLoopbackWebTransport({
    kind: 'loopback-webtransport',
    url: `https://127.0.0.1:${port}/citadel-agent/v1`,
    hashes: async () => (hashes === 'stored' ? storedHashesFor(record, port) : hashes),
    open: openBrowserWebTransport,
    onAnnouncement: (h) => { announcements.push([...h]); void rememberAnnouncement(record, port, h, Date.now()); },
    readyTimeoutMs: 8000,
  });
  const bindings = {
    init: async () => { throw new Error('url mode unused'); },
    restart: async () => { throw new Error('url mode unused'); },
    init_with_port: async (p: AgentFramePort) => { p.attach((f) => frames.push(f), (why) => { closedWith = why; }); (window as any).__port = p; },
    restart_with_port: async (p: AgentFramePort) => { (window as any).__port = p; },
  };
  try { await transport.connect(bindings); return 'connected'; } catch (e) { return `failed: ${e instanceof Error ? e.message : String(e)}`; }
}

(window as any).__wt = {
  connect,
  send: (text: string) => (window as any).__port.send(text),
  frames: () => [...frames],
  announcements: () => announcements.map((a) => [...a]),
  stored: (port: number) => storedHashesFor(record, port),
  violations: () => [...violations],
  closedWith: () => closedWith,
  close: async () => { await transport?.close(); },
};
