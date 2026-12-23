/**
 * What a window shows when a call's media is in another window of its session, on a bare page:
 * the notice with "Move it here" (`?state=held`), the same after the tap (`?state=moving`), and
 * what the window the call was taken from is told (`?state=moved`). Over the shipped notice, the
 * shipped toast and the shipped ledger: no agent, no call, no backend.
 * check-call-elsewhere-notice.mjs drives it for the words, overflow, tap targets and screenshots.
 * Not part of the app: serve.mjs builds it on its own.
 */
import { createRoot } from 'react-dom/client';
import { toast } from 'sonner';
import '@/index.css';
import '@/styles/brand-tokens.css';
import { paintHarnessLook } from '../harness-look';
import { Toaster } from '@/components/ui/sonner';
import { CallElsewhereNotice } from '@/components/call/CallElsewhereNotice';
import { eventEmitter } from '@/lib/event-emitter';
import { markHeldElsewhere } from '@/lib/call/identity/held-elsewhere';
import { CALL_MOVE_HERE, MOVED_TO_ANOTHER_WINDOW_NOTICE } from '@/lib/call/identity/identity-events';

const PEER: bigint = 2n;

/** Every state shown. A state not listed is refused, so a typo cannot pass as "nothing shown". */
const STATES: Readonly<Record<string, () => void>> = {
  none: (): void => undefined,
  held: (): void => markHeldElsewhere(PEER, true),
  // The session opened here: the notice goes, as it does when the agent answers the take-over.
  taken: (): void => { markHeldElsewhere(PEER, true); markHeldElsewhere(PEER, false); },
  moved: (): void => void toast(MOVED_TO_ANOTHER_WINDOW_NOTICE, { duration: Infinity }),
};

function Stage(): JSX.Element {
  return (
    <>
      <header className="border-b border-border px-3 py-2 text-sm font-medium">Call with Alex · 02:14</header>
      <CallElsewhereNotice />
      <main className="px-6 py-10 text-sm text-muted-foreground">The call's stage.</main>
      <Toaster />
    </>
  );
}

const params: URLSearchParams = new URLSearchParams(location.search);
document.documentElement.classList.toggle('dark', params.get('mode') !== 'light');
paintHarnessLook(params);
const state: string = params.get('state') ?? '';
const arrange: (() => void) | undefined = STATES[state];
if (arrange === undefined) throw new Error(`no such state: "${state}"; one of ${Object.keys(STATES).join(', ')}`);
// What the tap asks for is recorded on the page, for the check to read.
eventEmitter.on(CALL_MOVE_HERE, (): void => { document.documentElement.dataset.moveAsked = String(Number(document.documentElement.dataset.moveAsked ?? '0') + 1); });
const root: HTMLElement | null = document.getElementById('root');
if (root === null) throw new Error('the harness page has no #root');
createRoot(root).render(<Stage />);
// Once the page has mounted and its effects have run, as an agent's answer arrives: a toast
// raised before the toaster listens is shown by nobody.
window.setTimeout((): void => { arrange(); document.documentElement.dataset.harnessState = state; }, 100);
