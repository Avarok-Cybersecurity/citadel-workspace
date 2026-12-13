/**
 * The line under the peer's name: presence, then how messages travel, then the one security chip,
 * then the typing pill, all 22px tall and centred on one line. A phone keeps presence, folds the
 * chip to its icon and leaves the route to the details sheet.
 */
import type { IdentityMarkKind } from '@/lib/peer-identity/identity-copy';
import type { StatusDisplay } from '@/lib/chat-header/status-display';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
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
}

export function ChatStatusLine({ status, path, kind, openIdentity, identityHint, typing, phone }: ChatStatusLineProps): JSX.Element {
  if (phone) {
    return (
      <span className="flex h-[22px] min-w-0 items-center gap-[6px] overflow-hidden whitespace-nowrap text-[12px] text-muted-foreground" data-testid="chat-status-line">
        {status !== null && <Presence status={status} phone />}
        <SecurityGlyph kind={kind} />
        <TypingPill typing={typing} reserve={false} />
      </span>
    );
  }
  return (
    <div className="flex h-[22px] min-w-0 items-center gap-[10px] whitespace-nowrap text-[13px] text-muted-foreground" data-testid="chat-status-line">
      {status !== null && <Presence status={status} phone={false} />}
      {path !== null && (
        <>
          {status !== null && <span className="text-muted-foreground/60" aria-hidden="true">·</span>}
          <ConnectionPathLabel label={path} />
        </>
      )}
      <SecurityChip kind={kind} onOpen={openIdentity} hint={identityHint} />
      <TypingPill typing={typing} reserve />
    </div>
  );
}
