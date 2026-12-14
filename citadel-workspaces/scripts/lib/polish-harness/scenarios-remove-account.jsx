/**
 * Removing an account, drawn by its shipped pieces: the account manager's saved rows, the
 * confirmation and the shared removal hook. The agent is in memory: the account stays "removing"
 * until the check calls `window.__letTheAgentAnswer()`, and the server answers `?server=` (a
 * Deregister outcome; the first row is signed in, so it is asked).
 */
import { useCallback, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Toaster } from '@/components/ui/sonner';
import { SavedAccountRows } from '@/components/accounts/SavedAccountRows';
import { RemoveAccountDialog } from '@/components/accounts/RemoveAccountDialog';
import { useAccountRemoval } from '@/components/accounts/use-account-removal';

const q = (name, fallback) => new URLSearchParams(location.search).get(name) ?? fallback;
const HOST = 'stealth.work.avarok.net';
/** @type {import('@/types/session-types').StoredSession[]} */
const SAVED = /** @type {import('@/types/session-types').StoredSession[]} */ (/** @type {unknown} */ ([
  { username: 'johndoe', serverAddress: HOST, cid: 11n, lastConnected: 1_765_000_000_000, administers: true },
  { username: 'm.lindqvist-contractor-account', serverAddress: 'a-very-long-workspace-address.research-and-development.example.org:12349', cid: 12n },
]));
/** @type {import('citadel-workspace-client-ts').SessionInformation[]} */
const LIVE = /** @type {import('citadel-workspace-client-ts').SessionInformation[]} */ (/** @type {unknown} */ ([{ cid: 11n, username: 'johndoe', server_address: `wss://${HOST}/`, server_host: HOST, peer_connections: {} }]));
const AGENT = [{ cid: 13n, username: 'nologik', server: HOST, fullName: '' }];
// Test value: the bound is the flow's input; nothing here waits on it.
const BOUND = 35_000;

/** @param {(cid: bigint) => void} onGone @returns {import('@/lib/accounts/remove-account').RemoveAccountIO} */
function useInMemoryAgent(onGone) {
  const [io] = useState(() => ({
    claim: async () => null,
    deregister: async () => q('server', 'deregistered'),
    disconnect: async () => undefined,
    removeFromAgent: (/** @type {bigint} */ cid) => new Promise(/** @param {(value?: void) => void} resolve */ (resolve) => { window.__letTheAgentAnswer = () => { onGone(cid); resolve(); }; }),
    removeSavedRecord: async () => undefined,
    removed: () => undefined,
    log: () => undefined,
  }));
  return io;
}

function Removal() {
  const [gone, setGone] = useState(/** @type {bigint[]} */ ([]));
  const io = useInMemoryAgent((cid) => setGone((was) => [...was, cid]));
  const removal = useAccountRemoval(io, BOUND, useCallback(() => undefined, []));
  const keep = (/** @type {bigint | undefined} */ cid) => cid === undefined || !gone.includes(cid);
  return (
    <div className="min-h-screen bg-card p-4 sm:p-8">
      <div className="mx-auto max-w-[560px]">
        <SavedAccountRows
          saved={SAVED.filter((s) => keep(s.cid))}
          live={LIVE.filter((s) => keep(s.cid))}
          agent={AGENT.filter((a) => keep(a.cid))}
          signedOut={[]}
          me={null}
          lastConnected={() => 'Dec 6'}
          onSwitchLive={() => undefined}
          onSignIn={() => undefined}
          removal={removal}
        />
      </div>
      <RemoveAccountDialog candidate={removal.candidate} onCancel={removal.cancel} onConfirm={removal.confirm} />
      <Toaster />
    </div>
  );
}

export const REMOVE_ACCOUNT_SCENARIOS = {
  'remove-account': () => <MemoryRouter><Removal /></MemoryRouter>,
};
