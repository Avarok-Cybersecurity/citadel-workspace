/**
 * "What's new" as the signed-in app runs it (the real NewFeaturesHost), once per account: the
 * workspace server's answer is the one thing stood in for, by a ledger in this browser's
 * localStorage with the kernel's rule (kernel/new_features.rs: true to the account's first ask,
 * recorded as it answers). The first load is the account's first sign-in and shows the
 * invitation; a reload is its second sign-in, and shows nothing.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { NewFeaturesHost } from '@/components/new-features/NewFeaturesHost';
import { volunteerInviteSlide } from '@/components/new-features/volunteer/VolunteerInviteSlide';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { featuresStep, phoneStep, termsStep } from '@/lib/first-run-steps';
import { VOLUNTEER_FEATURE_ID } from '@/lib/new-features/volunteer-invite';
import { setSelectedUser } from '@/lib/tab-context';
import { workspaceState } from './workspace-state';

const ACCOUNT = { username: 'alice', cid: 4242n, tenant: 'bench.work.avarok.net' };
const LEDGER = `harness-whats-new-shown/${ACCOUNT.cid.toString()}`;
const OPEN_WORKSPACE = { state: workspaceState({ currentUser: { id: 'alice', username: 'alice', name: 'Alice' }, workspace: { id: 'w', name: 'Bench', metadata: new Uint8Array(), acceptedDomains: [] } }) };
const limits = { network: { bandwidth_kbps: { total: 5_000, per_peer: 2_000 }, tunnels: { total: 4, per_peer: 3 } } };
/** @type {import('citadel-internal-service-wasm-client').VolunteerSettings} */
const OFF = { mode: { enabled: false, limits, help_with_calls: false, vpn_relay: false, vpn_limits: { bandwidth_kbps: { total: 'Unlimited', per_peer: 'Unlimited' } } }, relay_use: 'workspace' };

/** The kernel's rule, kept where a reload finds it. */
async function claim() {
  const shown = localStorage.getItem(LEDGER) !== null;
  localStorage.setItem(LEDGER, '1');
  return !shown;
}

function VolunteerSource({ children }) {
  const [settings, setSettings] = useState(OFF);
  return children({ due: 'due', slide: volunteerInviteSlide({ settings, saving: false, pausesInBackground: false, onChange: setSettings }) });
}

const FEATURES = [{ id: VOLUNTEER_FEATURE_ID, introducedIn: 1, Source: VolunteerSource }];

function SignedIn() {
  const [ready, setReady] = useState(false);
  const step = useSyncExternalStore(featuresStep.subscribe, featuresStep.get, featuresStep.get);
  useEffect(() => {
    termsStep.set('clear');
    phoneStep.set('clear');
    void setSelectedUser({ selectedUsername: ACCOUNT.username, selectedCid: ACCOUNT.cid, selectedServerAddress: ACCOUNT.tenant }).then(() => setReady(true));
  }, []);
  return (
    <WorkspaceContext.Provider value={OPEN_WORKSPACE}>
      <main className="min-h-screen bg-background p-[24px] text-foreground">
        <h1 className="text-[20px] font-semibold">Bench</h1>
        <p data-testid="whats-new-step">{step === 'clear' ? 'Nothing new to show for alice' : step}</p>
      </main>
      {ready && <NewFeaturesHost features={FEATURES} context={{ resolveCid: async () => ACCOUNT.cid }} claim={claim} />}
    </WorkspaceContext.Provider>
  );
}

export const WHATS_NEW_ACCOUNT_SCENARIOS = { 'whats-new-account': () => <SignedIn /> };
