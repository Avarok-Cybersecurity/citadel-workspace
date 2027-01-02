/** The versions that have been published, newest first, each put back with one press. */
import type { PublishingState, ReleaseSummary } from 'citadel-workspace-client-ts';
import { cn } from '@/lib/utils';
import { PublishHistory } from './PublishHistory';
import { releasedAt } from './PublishStatusCard';
import { BUTTON, CARD, CARD_HEAD, MUTED, PILL_ACCENT, ROW } from './publishing-styles';

interface VersionListProps {
  state: PublishingState;
  nameOf: (username: string) => string;
  canPublish: boolean;
  busy: boolean;
  onRestore: (releaseId: string) => void;
}

export function VersionList({ state, nameOf, canPublish, busy, onRestore }: VersionListProps): JSX.Element | null {
  if (state.releases.length === 0) return null;
  return (
    <section aria-label="Published versions" className={CARD} data-testid="publish-versions">
      <div className={CARD_HEAD}>
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-foreground">Published versions</h3>
          <p className={MUTED}>The last {state.limits.max_releases} are kept. Putting one back leaves the draft as it is.</p>
        </div>
      </div>
      <ul>
        {state.releases.map((release: ReleaseSummary): JSX.Element => (
          <li key={release.id} className={cn(ROW, 'justify-between')} data-testid="publish-version">
            <div className="min-w-0 flex-1 basis-[180px]">
              <p className="text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">{release.title}</p>
              <p className={MUTED}>{releasedAt(release)} · {nameOf(release.by)}</p>
            </div>
            {release.id === state.live
              ? <span className={PILL_ACCENT}>Published now</span>
              : canPublish && (
                <button type="button" className={BUTTON} disabled={busy} onClick={(): void => onRestore(release.id)}
                  aria-label={`Put back “${release.title}” from ${releasedAt(release)}`}>Put this back</button>
              )}
          </li>
        ))}
      </ul>
      <PublishHistory history={state.history} nameOf={nameOf} />
    </section>
  );
}
