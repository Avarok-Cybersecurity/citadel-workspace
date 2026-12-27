/**
 * The first screen as it was found right after an agent update (2026-12-21): every account signed
 * out on its card, the installed agent's changes not being copied while the update lands, and a toast
 * up at the same time. Each notice is the shipped one (MirrorStatusNotice, the app's Toaster), fed
 * where the page feeds it: the mirror status a failed mirror, the restart phase an agent being
 * replaced. checks-first-screen-notices.mjs measures what covers what.
 */
import { useEffect } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { Toaster } from '@/components/ui/sonner';
import { FirstScreen } from '@/components/first-screen/FirstScreen';
import { MirrorStatusNotice } from '@/components/agent-setup/MirrorStatusNotice';
import { UnsentApartNotice } from '@/components/agent-setup/UnsentApartNotice';
import { createValueStore } from '@/lib/value-store';
import { Login } from '@/components/Login';
import { createMirrorStatus } from '@/lib/mobile-onboarding/mirror-status';
import { restartPhase } from '@/lib/agent-update/restart-phase';
import { accounts } from './scenarios-first-screen.jsx';

const NOTHING = () => {};
const status = createMirrorStatus();

/** Every account saved and signed out, none live: the screen after the restart. */
function allSignedOut() {
  const base = accounts(3);
  const live = { ...base.live, sessions: [] };
  return { ...base, live, count: base.saved.length };
}

function AfterAnUpdate() {
  useEffect(() => {
    restartPhase.set({ kind: 'restarting', target: '0.15.36', from: '0.15.34', deadlineAt: Date.now() + 120_000 });
    status.report({ error: new Error('the agent is restarting') });
    toast('Changes saved', { id: 'harness-toast', description: 'A toast that stays while the screen is measured.', duration: Infinity });
  }, []);
  const computer = new URLSearchParams(location.search).get('phone') !== '1';
  return (
    <>
      <FirstScreen accounts={allSignedOut()} computer={computer} signIn={<Login onNext={NOTHING} initialUsername={undefined} />} formOpen={false}
        onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
      <MirrorStatusNotice status={status} />
      <Toaster />
    </>
  );
}

/** A long name and a long host, whose messages go out only from this browser. */
/** @type {readonly import('@/lib/mobile-onboarding/unsent-apart').UnsentHere[]} */
const ONLY_HERE = [{ cid: 7n, account: 'alexandria.featherstonehaugh', workspace: 'tidewater-laboratories.tenants.example.com' }];
const unsent = createValueStore('harness-unsent', /** @type {typeof ONLY_HERE} */ ([]));

function MessagesOnlyHere() {
  // A copy says it, once the page is up.
  useEffect(() => unsent.set(ONLY_HERE), []);
  const computer = new URLSearchParams(location.search).get('phone') !== '1';
  return (
    <>
      <FirstScreen accounts={allSignedOut()} computer={computer} signIn={<Login onNext={NOTHING} initialUsername={undefined} />} formOpen={false}
        onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
      <UnsentApartNotice unsent={unsent} />
      <Toaster />
    </>
  );
}

const inTheApp = (screen) => <MemoryRouter><ConfirmDialogProvider><TooltipProvider>{screen}</TooltipProvider></ConfirmDialogProvider></MemoryRouter>;

export const FIRST_SCREEN_NOTICE_SCENARIOS = {
  'first-screen-notices': () => inTheApp(<AfterAnUpdate />),
  'unsent-apart-notice': () => inTheApp(<MessagesOnlyHere />),
};
