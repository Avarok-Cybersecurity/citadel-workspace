/**
 * The update banner (owner-approved 2026-12-14, boards F and G) in its three places, drawn by the
 * shipped components from the stores the worker's events feed:
 *   `update-first-screen` the banner in the first screen's flow, above the card;
 *   `update-app`          under the app's top bar, over a conversation with its composer;
 *   `updated-pill`        the page an update reloaded into.
 * `update=idle|download|bytes|install|apply|done|failed` is the step drawn (`bytes` is a download
 * the worker has counted). `agent-bytes=1` has the in-page agent's binary part way down, for the
 * phone's first screen (`first-screen&phone=1&settled=0`).
 */
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { FirstScreen } from '@/components/first-screen/FirstScreen';
import { Login } from '@/components/Login';
import { OfflineBanner } from '@/components/pwa/OfflineBanner';
import { UpdatedPill } from '@/components/pwa/UpdatedPill';
import { offerDeployNotice } from '@/lib/pwa/deploy-notice';
import { tellUpdateProgress } from '@/lib/pwa/update-progress';
import { UPDATED_FROM_KEY } from '@/lib/pwa/updated-mark';
import { BUILD_SEQ } from '@/lib/multi-instance/build-identity';
import { agentDownload } from '@/lib/mobile-onboarding/agent-download';

const q = (name) => new URLSearchParams(location.search).get(name);
const NOTHING = () => {};

/** What the worker would have said by the step drawn: its real events, in order. */
const STEPS = {
  idle: [],
  download: [{ kind: 'pressed' }],
  bytes: [{ kind: 'pressed' }, { kind: 'bytes', received: 4_404_019, total: 10_276_044 }],
  install: [{ kind: 'pressed' }, { kind: 'bytes', received: 10_276_044, total: 10_276_044 }],
  apply: [{ kind: 'pressed' }, { kind: 'step', step: 'apply' }],
  done: [{ kind: 'pressed' }, { kind: 'step', step: 'reload' }],
  failed: [{ kind: 'pressed' }, { kind: 'bytes', received: 4_712_000, total: 10_276_044 }, { kind: 'failed' }],
};
const step = q('update');
if (step !== null && step in STEPS) {
  offerDeployNotice({ reason: 'stale', accept: NOTHING });
  for (const event of STEPS[step]) tellUpdateProgress(event);
}
if (q('agent-bytes') === '1') agentDownload.set({ loaded: 4_404_019, total: 15_414_067 });

const computer = () => q('phone') !== '1';
const NO_ACCOUNTS = {
  live: { sessions: [], answered: true, disconnectTarget: null, setDisconnectTarget: NOTHING, glowingSessionCid: null, notificationCounts: new Map(), handleNavigate: async () => undefined },
  saved: [], personOf: () => '', workspaceOf: () => null, unreadable: false, count: 0, settled: true,
};

/** The app as it frames the banner: a 56px top bar, a conversation, and the composer at the foot. */
function App() {
  document.documentElement.style.setProperty('--app-header-height', '56px');
  const fixed = { position: 'fixed', left: 0, right: 0, display: 'flex', alignItems: 'center' };
  return (
    <MemoryRouter>
      <div className="bg-background text-foreground" style={{ minHeight: '100vh' }}>
        <header data-testid="frame-header" className="border-b border-border bg-card font-semibold" style={{ ...fixed, top: 0, height: 56, padding: '0 16px', zIndex: 10 }}># general</header>
        <main style={{ padding: 'calc(56px + var(--offline-banner-height, 0px) + 16px) 16px 96px' }}>
          {Array.from({ length: 8 }, (_, i) => <p key={i} className="text-muted-foreground" style={{ padding: '12px 0' }}>A message in the conversation, number {i + 1}.</p>)}
        </main>
        <footer data-testid="frame-footer" className="border-t border-border bg-card" style={{ ...fixed, bottom: 0, padding: 12 }}>
          <div className="border border-border text-sm text-muted-foreground" style={{ flex: 1, height: 44, display: 'flex', alignItems: 'center', borderRadius: 10, padding: '0 12px' }}>Message #general</div>
        </footer>
        <OfflineBanner />
      </div>
    </MemoryRouter>
  );
}

function Updated() {
  // The mark the page that reloaded left: one build behind this one.
  sessionStorage.setItem(UPDATED_FROM_KEY, String(BUILD_SEQ - 1));
  return <><App /><UpdatedPill /></>;
}

export const UPDATE_BANNER_SCENARIOS = {
  'update-first-screen': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <OfflineBanner />
      <FirstScreen accounts={NO_ACCOUNTS} computer={computer()} signIn={<Login onNext={NOTHING} initialUsername={undefined} />} formOpen={false} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
  'update-app': () => <App />,
  'updated-pill': () => <Updated />,
};
