/**
 * A phone's chat details, opened by tapping the peer's name: presence, how messages travel (the
 * route the phone's status line leaves out, its explanation written out rather than in a tooltip
 * a finger cannot hover), and the security chip as a 44px row that opens the identity screen.
 */
import { ChevronRight, Route } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { IdentityMarkKind } from '@/lib/peer-identity/identity-copy';
import type { StatusDisplay } from '@/lib/chat-header/status-display';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { securityChipOf } from '@/lib/chat-header/security-chip';
import { PathWords } from '../ConnectionPathLabel';
import { Presence } from './Presence';
import { SecurityChip } from './SecurityChip';

interface ChatDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  peerName: string;
  status: StatusDisplay | null;
  path: ChatPathLabel | null;
  kind: IdentityMarkKind | null;
  openIdentity: (() => void) | null;
  identityHint: string | null;
  /** Opens the network path dialog; omitted where it is not wired up. */
  onOpenPath?: () => void;
}

const ROW: string = 'flex min-h-[44px] items-center justify-between gap-3 text-[13px]';

export function ChatDetailsSheet({ open, onOpenChange, peerName, status, path, kind, openIdentity, identityHint, onOpenPath }: ChatDetailsSheetProps): JSX.Element {
  const review = (): void => { onOpenChange(false); openIdentity?.(); };
  const showPath = (): void => { onOpenChange(false); onOpenPath?.(); };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="pb-[max(1.5rem,env(safe-area-inset-bottom))]" data-testid="chat-details-sheet">
        <SheetHeader className="pr-8 text-left">
          <SheetTitle className="truncate">{peerName}</SheetTitle>
          <SheetDescription>Chat details</SheetDescription>
        </SheetHeader>
        <div className="mt-2 flex flex-col divide-y divide-border">
          {status !== null && <div className={ROW}><span className="text-foreground">Status</span><Presence status={status} phone={false} /></div>}
          {path !== null && (
            <div className="flex flex-col gap-1 py-3 text-[13px]" data-testid="chat-details-route">
              <div className="flex items-center justify-between gap-3"><span className="text-foreground">Messages travel</span><PathWords label={path} /></div>
              {path.tooltip !== null && <p className="text-muted-foreground">{path.tooltip}</p>}
            </div>
          )}
          {path !== null && onOpenPath !== undefined && (
            <button type="button" onClick={showPath} aria-haspopup="dialog" data-testid="chat-details-network-path"
              className={`${ROW} w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
              <span className="inline-flex items-center gap-2 text-foreground"><Route className="h-4 w-4 text-muted-foreground" aria-hidden="true" />Network path</span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </button>
          )}
          {openIdentity === null ? (
            <div className={ROW}><span className="text-foreground">Security</span><SecurityChip kind={kind} onOpen={null} hint={null} /></div>
          ) : (
            <button type="button" onClick={review} aria-label={`${securityChipOf(kind).name}. ${identityHint ?? ''}`} data-testid="chat-details-security"
              className={`${ROW} w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
              <span className="text-foreground">Security</span>
              <span className="inline-flex items-center gap-1"><SecurityChip kind={kind} onOpen={null} hint={null} /><ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" /></span>
            </button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
