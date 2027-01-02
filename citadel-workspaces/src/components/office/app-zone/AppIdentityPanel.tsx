/**
 * Shown in an app's place, over the app, while its session waits for the member's Citadel identity
 * to be unlocked on their agent (identity-gate.ts). The workspace's own panel: the app neither
 * draws it nor hears of it. It asks for no password itself: its button opens the workspace's dialog
 * (AppIdentityDialog.tsx). Unlocking, here or in another window, connects the app by itself.
 */
import { createContext, useContext, useId, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { IdentityGate } from '@/lib/citadel-apps/runtime/identity-gate';
import { socketAgent } from '@/lib/sign-in-with-citadel/agent-socket';
import type { IdentityPort } from '@/lib/sign-in-with-citadel/ports';
import { randomIndex } from '@/lib/sign-in-with-citadel/random-index';
import { AppIdentityDialog } from './AppIdentityDialog';
import { useIdentityUnlock, type IdentityUnlock } from './use-identity-unlock';

/** The agent's identity requests: this window's own socket, unless a test or a harness stands in for the agent. */
export const IdentityAgentContext: React.Context<IdentityPort> = createContext<IdentityPort>(socketAgent());

interface Words { readonly title: string; readonly why: string; readonly action: string }

function wordsFor(kind: IdentityUnlock['step']['kind'], appName: string): Words {
  const why: string = `${appName} connects as you with your Citadel identity`;
  if (kind === 'phrase') return { title: 'Finish setting up your Citadel identity', why: 'Write down its recovery phrase first.', action: 'Continue' };
  if (kind === 'none' || kind === 'create') return { title: 'Set up your Citadel identity', why: `${why}. This computer does not have one yet.`, action: 'Set up your identity' };
  return { title: 'Your Citadel identity is needed', why: `${why}. You are asked once after each sign-in here, not every time you open the app.`, action: 'Unlock' };
}

export default function AppIdentityPanel({ gate, appName }: { gate: IdentityGate; appName: string }): JSX.Element {
  const unlock: IdentityUnlock = useIdentityUnlock(gate, useContext(IdentityAgentContext), randomIndex);
  const [asking, setAsking] = useState<boolean>(false);
  const title: string = useId();
  const words: Words = wordsFor(unlock.step.kind, appName);
  const open = (): void => {
    if (unlock.step.kind === 'none') unlock.startCreating();
    setAsking(true);
  };
  const close = (): void => {
    if (unlock.step.kind === 'create' && !unlock.busy) unlock.stopCreating();
    setAsking(false);
  };
  return (
    <div className="absolute inset-0 flex overflow-auto bg-background p-[16px]" data-testid="app-identity-panel">
      <section aria-labelledby={title} className="m-auto grid w-full min-w-0 max-w-[420px] gap-[16px] rounded-xl border border-border bg-surface p-[16px] text-foreground">
        {unlock.step.kind === 'looking' ? <p id={title} role="status" className="text-sm text-muted-foreground">Asking your Citadel agent…</p> : (
          <>
            <div className="flex min-w-0 items-start gap-[10px]">
              <KeyRound className="mt-[2px] h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="grid min-w-0 gap-[4px]">
                <h2 id={title} className="break-words text-base font-semibold">{words.title}</h2>
                <p className="break-words text-sm text-muted-foreground">{words.why}</p>
              </div>
            </div>
            <Button className="min-h-[44px]" aria-haspopup="dialog" onClick={open} data-testid="app-identity-open">{words.action}</Button>
          </>
        )}
      </section>
      {asking && <AppIdentityDialog appName={appName} unlock={unlock} onClose={close} />}
    </div>
  );
}
