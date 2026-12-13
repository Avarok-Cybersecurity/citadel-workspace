/**
 * Requests to install an app that wait for this person, at the top of their Scratchpad. Each card
 * is drawn from the workspace server's own list (ListInstallAsks), never from a message: nothing
 * a peer or group sends, whatever it says, becomes a card, and only the server says who asked.
 * A request waits there until it is answered, so whoever was offline finds it on return, and one
 * answered by someone else is gone at the next reading. Approve and Decline open Requests in the
 * App Store, where the answer is given.
 */
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import type { ReadAsk } from '@/lib/citadel-apps/wire/apps-social-answer';
import { askPlace } from '@/lib/citadel-apps/ask-model';
import type { AppsTransport } from '@/lib/workspace-service/apps-operations';
import { useInstallAsks, type AsksView } from '@/components/citadel-apps/marketplace/use-install-asks';

export interface ScratchpadAsksProps {
  transport: AppsTransport;
  /** Opens the App Store on Requests. */
  openRequests: () => void;
  /** Subscribes to the server's nudge that something waits; answers the unsubscribe. */
  onNudge: (reread: () => void) => () => void;
}

export function ScratchpadAsks({ transport, openRequests, onNudge }: ScratchpadAsksProps): JSX.Element | null {
  const asks: AsksView = useInstallAsks(transport);
  useEffect((): (() => void) => onNudge(asks.reload), [onNudge, asks.reload]);
  if (asks.state.kind !== 'ready') return null;
  const open: ReadAsk[] = asks.state.asks.toAnswer.filter((a: ReadAsk): boolean => a.state === 'Open');
  if (open.length === 0) return null;
  return (
    <section className="flex flex-col gap-[8px] border-b border-border px-[12px] py-[8px]" aria-label="Requests waiting for you" data-testid="scratchpad-asks">
      {open.map((ask: ReadAsk) => (
        <article key={ask.id} className="flex flex-col gap-[4px] rounded-lg border border-border bg-card p-[12px] text-card-foreground" data-testid="scratchpad-ask-card" data-ask-id={ask.id}>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Request from the workspace</p>
          <p className="break-words text-sm text-foreground"><span className="font-medium">{ask.asked_by}</span> asked for {ask.app_name} for {askPlace(ask.scope)}.</p>
          {ask.note !== '' && <p className="whitespace-pre-wrap break-words text-sm text-foreground/80">{ask.note}</p>}
          <div className="flex flex-wrap gap-[8px]">
            <Button className="min-h-[44px]" onClick={openRequests} data-testid="scratchpad-ask-approve">Approve</Button>
            <Button variant="outline" className="min-h-[44px]" onClick={openRequests} data-testid="scratchpad-ask-decline">Decline</Button>
          </div>
        </article>
      ))}
    </section>
  );
}
