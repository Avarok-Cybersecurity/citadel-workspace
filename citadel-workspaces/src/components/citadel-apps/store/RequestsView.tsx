/**
 * The store's Requests: what this person could answer, newest first, and what they asked and how
 * each was answered. Both lists are the server's; nothing here decides who may answer.
 */
import type { AppInstall, InstallScope } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { ReadAsk } from '@/lib/citadel-apps/wire/apps-social-answer';
import { askStateLine } from '@/lib/citadel-apps/ask-model';
import { scopeSentence } from '@/lib/citadel-apps/scope-sentence';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import type { AppsTransport } from '@/lib/workspace-service/apps-operations';
import type { AsksState, AsksView } from '../marketplace/use-install-asks';
import type { MarketplaceViewer } from '../marketplace/marketplace-types';
import { AskToAnswer } from '../marketplace/AskToAnswer';

interface RequestsViewProps {
  asks: AsksView;
  apps: readonly ListedApp[];
  transport: AppsTransport;
  viewer: MarketplaceViewer;
  onInstalled: (install: AppInstall) => void;
}

export function RequestsView({ asks, apps, transport, viewer, onInstalled }: RequestsViewProps): JSX.Element {
  const s: AsksState = asks.state;
  if (s.kind === 'loading') return <p role="status" className="py-[12px] text-sm text-muted-foreground">Loading requests…</p>;
  if (s.kind === 'failed') return <p className="py-[12px] text-sm text-muted-foreground" data-testid="apps-requests-failed">Requests could not be loaded. {refusalCopy(s.refusal)}</p>;
  const where = (scope: InstallScope): string => scopeSentence(scope, viewer.reach(scope), viewer.nodeName).replace(/^Just you$/, 'Just them');
  const listed = (ask: ReadAsk): ListedApp | null => apps.find((a: ListedApp) => a.manifest.id === ask.app_id) ?? null;
  const { mine, toAnswer } = s.asks;
  if (mine.length === 0 && toAnswer.length === 0) {
    return <p className="py-[32px] text-sm text-muted-foreground" data-testid="apps-requests-empty">No requests yet. When someone asks for an app, it appears here.</p>;
  }
  return (
    <div className="flex flex-col gap-[24px]" data-testid="apps-requests">
      {toAnswer.length > 0 && (
        <section className="flex flex-col gap-[8px]" aria-labelledby="apps-requests-to-answer">
          <h2 id="apps-requests-to-answer" className="text-base font-semibold text-foreground">Waiting for you</h2>
          <ul className="flex flex-col gap-[8px]">
            {toAnswer.map((ask: ReadAsk) => (
              <AskToAnswer key={ask.id} ask={ask} app={listed(ask)} where={where(ask.scope)} transport={transport} onInstalled={onInstalled} onAnswered={asks.reload} />
            ))}
          </ul>
        </section>
      )}
      {mine.length > 0 && (
        <section className="flex flex-col gap-[8px]" aria-labelledby="apps-requests-mine">
          <h2 id="apps-requests-mine" className="text-base font-semibold text-foreground">Your requests</h2>
          <ul className="flex flex-col gap-[8px]">
            {mine.map((ask: ReadAsk) => (
              <li key={ask.id} className="flex flex-col gap-[2px] rounded-lg border border-border p-[12px]" data-testid="apps-my-ask" data-ask-id={ask.id}>
                <span className="break-words font-medium text-foreground">{ask.app_name}</span>
                <span className="break-words text-sm text-muted-foreground">For: {scopeSentence(ask.scope, viewer.reach(ask.scope), viewer.nodeName)}</span>
                <span className="text-sm text-foreground">{askStateLine(ask.state)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
