/**
 * The phone's chrome, from the owner's iPhone report (2026-12): the connection strip against what
 * the person opens (the navigation drawer, the download row's explanation, the top bar's), the
 * agent page's own way back, and the browser signals the in-page agent hears network changes by.
 * Real components throughout; the input is a retry the agent reports, as the strip receives it.
 */
import { useEffect, useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { browserNetworkSignals } from 'citadel-internal-service-wasm-client';
import { Sidebar, SidebarContent, SidebarProvider, useSidebar } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { OfflineBanner } from '@/components/pwa/OfflineBanner';
import { MobileDrawerHeader } from '@/components/layout/MobileDrawerHeader';
import { TopBarAgentDownloadChip } from '@/components/agent-setup/TopBarAgentDownloadChip';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { applyRetryNotice, NO_RETRIES, readRetryNotice, retryProgress } from '@/lib/reconnect/retry-progress';
import Agent from '@/pages/Agent';

/** A retry as the WASM client hands it over (u64 as BigInt, None as undefined). */
function retry(target, attempt, nextMs) {
  return { SupervisorNotification: { cid: 7n, peer_cid: undefined, state: 'Degraded', request_id: undefined, retrying: target, attempt, reason: 'Unreachable', next_retry_ms: nextMs } };
}

/** `targets` retried, as the strip's store holds them. */
function retrying(targets) {
  let state = NO_RETRIES;
  for (const [target, attempt, nextMs] of targets) {
    const notice = readRetryNotice(retry(target, attempt, nextMs));
    if (notice === null) throw new Error(`the strip does not read a ${target} retry`);
    state = applyRetryNotice(state, notice, Date.now());
  }
  retryProgress.set(state);
}

function OpenDrawer() {
  const { setOpenMobile } = useSidebar();
  return <button type="button" data-testid="open-drawer" onClick={() => setOpenMobile(true)} className="m-4 min-h-[44px] rounded-md border px-3">Menu</button>;
}

/** The app's frame: header height published, a strip showing, the top bar's chip and the drawer. */
function Shell() {
  agentMode.set('worker');
  useEffect(() => {
    document.documentElement.style.setProperty('--app-header-height', '3.5rem');
    retrying([['ServerLink', 3, 60_000]]);
  }, []);
  return (
    <MemoryRouter>
      <SidebarProvider>
        <TooltipProvider>
          <header className="fixed inset-x-0 top-0 z-50 flex h-14 items-center justify-between border-b border-border bg-background px-4" data-testid="chip-row">
            <OpenDrawer />
            <TopBarAgentDownloadChip />
          </header>
          <Sidebar><MobileDrawerHeader /><SidebarContent><p className="p-4">Hierarchy</p></SidebarContent></Sidebar>
          <OfflineBanner />
        </TooltipProvider>
      </SidebarProvider>
    </MemoryRouter>
  );
}

/** The strip for a session whose network watch retries: nothing the person can act on, so nothing shown. */
function WatchRetry({ also }) {
  useEffect(() => { retrying(also ? [['NetworkWatch', 8, 48_000], ['ServerLink', 2, 8000]] : [['NetworkWatch', 8, 48_000]]); }, [also]);
  return <MemoryRouter><OfflineBanner /><p data-testid="watch-retry-ready">ready</p></MemoryRouter>;
}

/** What the page forwards to the in-page agent, recorded in order. */
function Signals() {
  const [heard, setHeard] = useState(/** @type {string[]} */ ([]));
  useEffect(() => browserNetworkSignals({ window, document, connection: navigator.connection }).subscribe((r) => setHeard((h) => [...h, r])), []);
  return <ol data-testid="signals-heard">{heard.map((r, i) => <li key={i}>{r}</li>)}</ol>;
}

/** The agent page opened from inside the workspace, with the strip showing over a page that has no header. */
function AgentPage() {
  useEffect(() => { document.documentElement.style.removeProperty('--app-header-height'); retrying([['ServerLink', 3, 60_000]]); }, []);
  return (
    <MemoryRouter initialEntries={['/', '/workspace', '/agent']} initialIndex={2}>
      <OfflineBanner />
      <Routes>
        <Route path="/workspace" element={<p data-testid="back-in-workspace">workspace</p>} />
        <Route path="/agent" element={<Agent />} />
        <Route path="*" element={<p data-testid="landing">landing</p>} />
      </Routes>
    </MemoryRouter>
  );
}

/**
 * The keyboard as #392's gate drives it (mobile-fit-probe installDrivenViewport): `window.__keyboard(height,
 * offsetTop)` shrinks and pans the visual viewport, and the shell box is published as the app's
 * keyboard-inset.ts publishes it (`--app-height`, `--app-top`). Defined here until #392 lands both.
 */
function useDrivenKeyboard() {
  useEffect(() => {
    const root = document.documentElement;
    window.__keyboard = (height, offsetTop) => {
      if (height === null) { root.style.removeProperty('--app-height'); root.style.removeProperty('--app-top'); return; }
      root.style.setProperty('--app-height', `${height}px`);
      root.style.setProperty('--app-top', `${offsetTop}px`);
    };
    return () => { delete window.__keyboard; };
  }, []);
}

/** A dialog with a field in it, and the strip, under the app header: what the keyboard must not hide. */
function KeyboardOpen() {
  useDrivenKeyboard();
  useEffect(() => { document.documentElement.style.setProperty('--app-header-height', '3.5rem'); retrying([['ServerLink', 3, 60_000]]); }, []);
  return (
    <MemoryRouter>
      <OfflineBanner />
      <Dialog open>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
          <DialogDescription>A new name for this space.</DialogDescription>
          <input aria-label="Name" className="h-11 rounded-md border px-3 text-base" defaultValue="General" />
        </DialogContent>
      </Dialog>
    </MemoryRouter>
  );
}

export const MOBILE_CHROME_SCENARIOS = {
  'mobile-chrome-keyboard': KeyboardOpen,
  'mobile-chrome-shell': Shell,
  'mobile-chrome-watch-retry': () => <WatchRetry also={false} />,
  'mobile-chrome-link-retry': () => <WatchRetry also={true} />,
  'mobile-chrome-signals': Signals,
  'mobile-chrome-agent-page': AgentPage,
};
