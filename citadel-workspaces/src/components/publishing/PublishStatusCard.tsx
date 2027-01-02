/**
 * What visitors see now: nothing, or the page at its address, since when and by whom. Said from
 * what the server that shows pages answers, not from what was last asked of it.
 */
import { Copy, ExternalLink, Globe } from 'lucide-react';
import { toast } from 'sonner';
import type { PublishingState, ReleaseSummary } from 'citadel-workspace-client-ts';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { formatDateTime } from '@/lib/format-time';
import { cn } from '@/lib/utils';
import { BUTTON, BUTTON_DANGER, CARD, MUTED } from './publishing-styles';

interface PublishStatusCardProps {
  state: PublishingState;
  nameOf: (username: string) => string;
  canPublish: boolean;
  busy: boolean;
  onTakeDown: () => void;
}

export const releasedAt = (release: ReleaseSummary): string => formatDateTime(Number(release.at) * 1000);

function headline({ live, health }: PublishingState): string {
  if (health === 'Unknown') return 'Could not check what visitors see right now';
  if (health === 'Differs') return 'Visitors do not see what was last published';
  return live === null ? 'Not published' : 'Published';
}

function detail(state: PublishingState, nameOf: (username: string) => string): string {
  if (state.health === 'Differs') return 'Publish the draft again, or take the page down.';
  const release: ReleaseSummary | undefined = state.releases.find((r: ReleaseSummary): boolean => r.id === state.live);
  if (release !== undefined) return `“${release.title}”, by ${nameOf(release.by)} on ${releasedAt(release)}. Anyone with the address can read it.`;
  if (state.place === 'NotSetUp') return 'This workspace has no public address yet. You can write and save the draft now.';
  return 'Nobody outside this workspace can see this page.';
}

export function PublishStatusCard({ state, nameOf, canPublish, busy, onTakeDown }: PublishStatusCardProps): JSX.Element {
  const { copy } = useCopyToClipboard();
  // A refusal is toasted by useCopyToClipboard.
  const copyAddress = async (text: string): Promise<void> => { if (await copy(text)) toast.success('Address copied'); };
  const up: boolean = state.live !== null && state.health === 'Up';
  const address: string | null = state.live !== null && state.place !== 'NotSetUp' ? state.place.At.page : null;
  return (
    <section aria-label="What visitors see" className={cn(CARD, 'grid gap-[10px] px-[16px] py-[14px]')} data-testid="publish-status" data-health={state.health}>
      <div className="flex items-start gap-[10px]">
        <Globe aria-hidden="true" className={cn('mt-[2px] h-[18px] w-[18px] shrink-0', up ? 'text-success' : 'text-muted-foreground')} />
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-foreground" role="status">{headline(state)}</h3>
          <p className={cn(MUTED, 'text-[13px] [overflow-wrap:anywhere]')}>{detail(state, nameOf)}</p>
        </div>
      </div>
      {address !== null && (
        <div className="flex flex-wrap items-center gap-[8px]">
          <span className="min-w-0 max-w-full font-mono text-[13px] text-foreground [overflow-wrap:anywhere] max-md:basis-full" data-testid="publish-address">{address}</span>
          <a className={BUTTON} href={address} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" className="h-[14px] w-[14px]" />Open</a>
          <button type="button" className={BUTTON} onClick={(): void => { void copyAddress(address); }}><Copy aria-hidden="true" className="h-[14px] w-[14px]" />Copy address</button>
          {canPublish && <button type="button" className={BUTTON_DANGER} disabled={busy} onClick={onTakeDown} data-testid="publish-take-down">Take down</button>}
        </div>
      )}
    </section>
  );
}
