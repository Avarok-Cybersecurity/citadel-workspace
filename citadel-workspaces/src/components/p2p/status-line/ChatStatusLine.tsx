/**
 * The line under the peer's name: presence, then how messages travel, then the one security chip,
 * then the typing pill, all 22px tall and centred on one line. A phone keeps presence (the typing
 * pill crossfades into its place), folds the chip to its icon and leaves the route to the details sheet.
 */
import type { IdentityMarkKind } from '@/lib/peer-identity/identity-copy';
import type { StatusDisplay } from '@/lib/chat-header/status-display';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { BackToAutomatic } from '@/components/network-path/ChosenRouteLine';
import { ConnectionPathLabel } from '../ConnectionPathLabel';
import { Presence } from './Presence';
import { SecurityChip, SecurityGlyph } from './SecurityChip';
import { TypingPill } from './TypingPill';

interface ChatStatusLineProps {
  status: StatusDisplay | null;
  /** Null when no route is shown (offline, paused, or none reported). */
  path: ChatPathLabel | null;
  kind: IdentityMarkKind | null;
  openIdentity: (() => void) | null;
  identityHint: string | null;
  typing: boolean;
  phone: boolean;
  /** Opens the network path dialog from the route; omitted where it is not wired up. */
  onOpenPath?: () => void;
  /** The route was chosen by the person: the press back to automatic, null while it is on its way. Omitted under automatic. */
  onAutomatic?: (() => void) | null;
}

export function ChatStatusLine({ status, path, kind, openIdentity, identityHint, typing, phone, onOpenPath, onAutomatic }: ChatStatusLineProps): JSX.Element {
  if (phone) {
    return (
      <span className="flex h-[22px] min-w-0 items-center gap-[6px] overflow-hidden whitespace-nowrap text-[12px] text-muted-foreground" data-testid="chat-status-line">
        {/* One slot for presence and the typing pill, stacked in a single grid cell: as wide as the
            wider of the two, so the crossfade moves nothing and neither is ever cut. */}
        <span className="grid shrink-0 items-center justify-items-start [grid-template-areas:'slot']" data-testid="chat-presence-slot">
          {status !== null && (
            <span className={`flex [grid-area:slot] transition-opacity duration-200 ease-out ${typing ? 'opacity-0' : 'opacity-100'}`} aria-hidden={typing ? true : undefined}>
              <Presence status={status} phone />
            </span>
          )}
          <span className="flex [grid-area:slot]"><TypingPill typing={typing} compact /></span>
        </span>
        <SecurityGlyph kind={kind} />
      </span>
    );
  }
  return (
    <div className="flex h-[22px] min-w-0 items-center gap-[10px] whitespace-nowrap text-[13px] text-muted-foreground" data-testid="chat-status-line">
      {status !== null && <Presence status={status} phone={false} />}
      {path !== null && (
        <>
          {status !== null && <span className="text-muted-foreground/60" aria-hidden="true">·</span>}
          <ConnectionPathLabel label={path} onOpenPath={onOpenPath} />
          {onAutomatic !== undefined && <BackToAutomatic onBack={onAutomatic} className="relative min-h-[22px] px-[8px] after:absolute after:inset-x-0 after:-inset-y-[11px] after:content-[''] [@media(pointer:coarse)]:min-h-[22px]" />}
        </>
      )}
      <SecurityChip kind={kind} onOpen={openIdentity} hint={identityHint} />
      <TypingPill typing={typing} compact={false} />
    </div>
  );
}
