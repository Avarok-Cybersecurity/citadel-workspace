/**
 * The agent-connection dialog in each of its states, and the pill under the header in each of
 * its words (owner-approved redesign, 2026-12-13), over an app frame: a header, a banner strip
 * under it and a composer at the foot, so a check can tell whether anything overlaps them.
 *
 * The real ConnectionRetryModal and AgentConnectionPill; what a scenario sets is their INPUT --
 * the window's stores, a navigator, an `onRetry` -- never the component.
 */
import { ConnectionRetryModal } from '@/components/ConnectionRetryModal';
import { AgentInBrowserNotice } from '@/components/agent-setup/AgentInBrowserNotice';
import { AgentConnectionPill } from '@/components/connection/AgentConnectionPill';
import { BugReportHost } from '@/components/bug-report/BugReportHost';
import { installConnectionTrace, traceConnection } from '@/lib/bug-report/connection-trace';
import { agentSeen } from '@/lib/connection-states/agent-seen';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { agentRefusesThisPage } from '@/lib/mobile-onboarding/agent-refusal';
import { browserCopyAge, installedAgentRecovery } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { agentFacts } from '@/lib/agent-update/agent-facts';
import { pageTypesHash } from '@/lib/agent-update/types-step';
import { releasedAgent } from '@/lib/agent-update/released-agent';
import { agentUpdate } from '@/lib/agent-update/update-state';
import { AGENT_PILL_DELAY_MS, agentLossNotice, installAgentRestartNotice } from '@/lib/reconnect/agent-restart';
import { PAGE_WINDOW_TIMER } from '@/lib/page-timer';

const HEADER = '3.5rem';
const BANNER_PX = 36;

/**
 * What the app lays out around the dialog and the pill, publishing the same variables it does.
 * Inline styles: this directory is outside Tailwind's content, so only classes the app uses exist.
 */
/** @type {import('react').CSSProperties} */
const fixed = { position: 'fixed', left: 0, right: 0, display: 'flex', alignItems: 'center', boxSizing: 'border-box' };
function Frame({ children }) {
  const root = document.documentElement.style;
  root.setProperty('--app-header-height', HEADER);
  root.setProperty('--offline-banner-height', `${BANNER_PX}px`);
  return (
    <div className="bg-background text-foreground" style={{ minHeight: '100vh' }}>
      <header data-testid="frame-header" className="border-b border-border bg-card font-semibold" style={{ ...fixed, top: 0, height: 'var(--app-header-height)', padding: '0 16px', zIndex: 10 }}># general</header>
      <div data-testid="frame-banner" className="border-b border-surface bg-muted text-sm" style={{ ...fixed, top: 'var(--app-header-height)', height: BANNER_PX, justifyContent: 'center', zIndex: 110 }}>A strip of the banner stack</div>
      <main style={{ padding: `calc(var(--app-header-height) + ${BANNER_PX + 72}px) 16px 96px` }}>
        {Array.from({ length: 6 }, (_, i) => <p key={i} className="text-muted-foreground" style={{ padding: '12px 0' }}>A message in the conversation behind, number {i + 1}.</p>)}
      </main>
      <footer data-testid="frame-footer" className="border-t border-border bg-card" style={{ ...fixed, bottom: 0, padding: 12 }}>
        <div className="border border-border text-sm text-muted-foreground" style={{ flex: 1, height: 44, display: 'flex', alignItems: 'center', borderRadius: 10, padding: '0 12px' }}>Message #general</div>
      </footer>
      {children}
    </div>
  );
}

const fails = () => Promise.reject(new Error('WebSocket to the agent closed before opening (1006)'));
/** @type {() => Promise<void>} */
const never = () => new Promise(() => undefined);
/** A navigator as the components read it: only the fields they use. @type {(over: Record<string, unknown>) => Navigator} */
const here = (over) => /** @type {Navigator} */ (/** @type {unknown} */ ({ platform: navigator.platform, userAgent: navigator.userAgent, maxTouchPoints: 0, permissions: navigator.permissions, ...over }));
const DENIED = {
  query: () => Promise.resolve({ state: 'denied', addEventListener: () => undefined, removeEventListener: () => undefined }),
};
const IPHONE = /** @type {Navigator} */ (/** @type {unknown} */ ({ platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 }));

/**
 * @typedef {object} WindowState
 * @property {import('@/lib/connection-states/agent-seen').AgentSeen} seen
 * @property {import('@/lib/mobile-onboarding/agent-mode').AgentMode} [mode]
 * @property {boolean} [outdated]
 * @property {import('@/lib/mobile-onboarding/installed-agent-recovery').RecoveryState} [recovery]
 */

/**
 * The window as each state finds it. `seen` is set after the device record is read, so it wins.
 * @param {WindowState} state
 */
function setWindow({ seen, mode = 'loopback', outdated = false, recovery = 'none' }) {
  agentMode.set(mode);
  installedAgentRecovery.set(recovery);
  agentSeen.set(seen);
  releasedAgent.set(outdated ? '0.9.2' : null);
  agentFacts.set(outdated ? { version: '0.8.7', typesHash: '3f9a1c07aa11' } : {});
  pageTypesHash.set(outdated ? 'b81e44d2bb22' : null);
  agentUpdate.set(outdated ? { current: '0.8.7', latest: '0.9.2', notesUrl: '', downloadUrl: '', ready: true } : null);
}

/** @param {WindowState & { nav?: Navigator, onRetry?: () => Promise<void> }} props */
function Dialog({ seen, mode, outdated, recovery, nav = here({}), onRetry = fails }) {
  setWindow({ seen, mode, outdated, recovery });
  // maxRetries 1: one silent attempt and no more, so the button is at rest when it is measured.
  return <Frame><ConnectionRetryModal isOpen onClose={() => undefined} onRetry={onRetry} maxRetries={1} navigatorRef={nav} /></Frame>;
}

/** An agent that keeps the accounts to itself is away: this browser's copy is three days old. */
function AgentAway() {
  browserCopyAge.set({ kind: 'given', lapsedAgoMs: 3 * 86_400_000 });
  return <Dialog seen="seen" recovery="waiting" />;
}

/** The dialog with the app's reporter beside it and a trace holding one dropped socket, as main.tsx keeps it. */
function Report() {
  /** @type {readonly import('@/lib/bug-report/connection-trace').ConnectionEvent[]} */
  let saved = [];
  installConnectionTrace('0a1b2c3d', { now: Date.now, load: () => saved, save: (events) => { saved = events; } });
  traceConnection('socket-down', '1006');
  return <><Dialog seen="seen" /><BugReportHost /></>;
}

const PROMPT = {
  query: () => Promise.resolve({ state: 'prompt', addEventListener: () => undefined, removeEventListener: () => undefined }),
};

/** A hosted page's host: the harness itself is served from loopback, where the permission plays no part (accessForPage). */
const HOSTED = 'acme.avarok.net';

/**
 * `permissions` undefined: a browser without Chrome's loopback permission, so nothing is to be asked.
 * @param {{ notice: import('@/lib/reconnect/agent-restart').AgentLossNotice, permissions?: Pick<Permissions, 'query'> | Record<string, unknown>, mode?: import('@/lib/mobile-onboarding/agent-mode').AgentMode }} props
 */
function Pill({ notice, permissions, mode = 'loopback' }) {
  agentMode.set(mode);
  agentLossNotice.set(notice);
  return <Frame><AgentConnectionPill navigatorRef={here({ permissions })} pageHost={HOSTED} /></Frame>;
}

let heardOnce = false;
/**
 * The real notice on the page's own clock, told what a page hears when its agent restarts: lost,
 * then, with the pill up, back twice (the socket's state, then the connection), as the leader and
 * every other tab are told. Once per page load, whatever renders twice.
 */
function PillBackTwice() {
  agentMode.set('loopback');
  if (!heardOnce) {
    heardOnce = true;
    const handlers = new Map();
    const hear = (event, payload) => handlers.get(event)?.(payload);
    installAgentRestartNotice({ on: (event, handler) => { handlers.set(event, handler); }, after: PAGE_WINDOW_TIMER, show: agentLossNotice.set, updating: () => false });
    hear('on-ws-connection-success');
    hear('websocket-disconnected');
    setTimeout(() => { hear('agent-socket-state', { up: true }); hear('on-ws-connection-success'); }, AGENT_PILL_DELAY_MS + 500);
  }
  return <Frame><AgentConnectionPill navigatorRef={here({})} pageHost={HOSTED} /></Frame>;
}

/** A computer running Citadel in this browser beside an agent that turned the page away. */
function RefusedNotice() {
  agentMode.set('worker');
  agentRefusesThisPage.set(true);
  return <Frame><AgentInBrowserNotice mode={agentMode} refuses={agentRefusesThisPage} computer installedKnownHere={async () => false} /></Frame>;
}

export const CONNECTION_SCENARIOS = {
  'notice-agent-refused': () => <RefusedNotice />,
  'conn-agent-refused': () => <Dialog seen="seen" recovery="refused" />,
  'conn-not-reachable': () => <Dialog seen="seen" />,
  'conn-reconnecting': () => <Dialog seen="seen" onRetry={never} />,
  'conn-not-installed': () => <Dialog seen="never" />,
  'conn-outdated': () => <Dialog seen="seen" outdated />,
  'conn-permission-denied': () => <Dialog seen="never" nav={here({ permissions: DENIED })} />,
  'conn-in-page-stopped': () => <Dialog seen="never" mode="worker" />,
  'conn-no-agent-device': () => <Dialog seen="never" nav={IPHONE} />,
  'conn-menu-bar-recovery': () => <Dialog seen="seen" recovery="needed" />,
  'conn-agent-away': () => <AgentAway />,
  'conn-report': () => <Report />,
  'pill-reconnecting': () => <Pill notice={{ kind: 'pill', updating: false }} />,
  'pill-updating': () => <Pill notice={{ kind: 'pill', updating: true }} />,
  'pill-connected': () => <Pill notice={{ kind: 'connected' }} />,
  'pill-back-twice': () => <PillBackTwice />,
  'pill-down': () => <Pill notice={{ kind: 'escalated' }} />,
  'pill-prompt': () => <Pill notice={{ kind: 'escalated' }} permissions={PROMPT} />,
  // A computer running Citadel in the tab, healthy, where Chrome has still to ask: the pill that asks.
  'pill-prompt-working': () => <Pill notice={{ kind: 'none' }} permissions={PROMPT} mode="worker" />,
  // The same, refused: the quiet pill whose press asks for the permission-denied state.
  'pill-blocked': () => <Pill notice={{ kind: 'none' }} permissions={DENIED} mode="worker" />,
};
