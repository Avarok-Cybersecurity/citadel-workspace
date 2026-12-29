/** Who published the page, put a version back or took it down, and when: newest first, opened when asked for. */
import { ChevronRight } from 'lucide-react';
import type { PublishAction, PublishEvent } from 'citadel-workspace-client-ts';
import { formatDateTime } from '@/lib/format-time';
import { MUTED, ROW } from './publishing-styles';

const DID: Record<PublishAction, string> = { Published: 'published', PutBack: 'put back', TakenDown: 'took down' };

/** `Mara Lindqvist took down “Tides”`. */
function said(event: PublishEvent, nameOf: (username: string) => string): string {
  return `${nameOf(event.by)} ${DID[event.action]} ${event.release === null ? 'the page' : `“${event.release.title}”`}`;
}

export function PublishHistory({ history, nameOf }: { history: readonly PublishEvent[]; nameOf: (username: string) => string }): JSX.Element {
  return (
    <details className="group border-t border-border" data-testid="publish-history">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-[6px] px-[16px] text-[13px] font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-[16px] w-[16px] shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        Who changed what visitors see
      </summary>
      <ul>
        {history.map((event: PublishEvent, i: number): JSX.Element => (
          <li key={history.length - i} className={ROW} data-testid="publish-event">
            <div className="min-w-0">
              <p className="text-[13px] text-foreground [overflow-wrap:anywhere]">{said(event, nameOf)}</p>
              <p className={MUTED}>{formatDateTime(Number(event.at) * 1000)}</p>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
