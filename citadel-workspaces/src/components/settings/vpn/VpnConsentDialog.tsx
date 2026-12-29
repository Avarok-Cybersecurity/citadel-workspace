/**
 * The consent asked once before first use (03 §3.7, 10 §10.7): of a workspace's servers, or of a
 * person's connection. Whoever handles the traffic can see where it goes, and the dialog says so
 * at the moment it matters. Agreeing is recorded by the agent (lib/vpn/consent.ts agreeAction),
 * never by the page; the texts come from CONSENT_COPY.
 */
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { CONSENT_COPY } from '@/lib/vpn/copy';
import type { ConsentSubject } from '@/lib/vpn/consent';

export interface VpnConsentDialogProps {
  subject: ConsentSubject | null;
  agreeing: boolean;
  onAgree: () => void;
  onCancel: () => void;
}

export function VpnConsentDialog({ subject, agreeing, onAgree, onCancel }: VpnConsentDialogProps): JSX.Element {
  const title: string = subject === null ? '' : subject.kind === 'workspace' ? CONSENT_COPY.workspaceTitle(subject.workspace) : CONSENT_COPY.personTitle(subject.name);
  const body: string = subject === null ? '' : subject.kind === 'workspace' ? CONSENT_COPY.workspace(subject.workspace) : CONSENT_COPY.person(subject.name);
  return (
    <AlertDialog open={subject !== null} onOpenChange={(open: boolean): void => { if (!open) onCancel(); }}>
      <AlertDialogContent data-testid="vpn-consent">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-[44px] md:min-h-[36px]" disabled={agreeing}>{CONSENT_COPY.cancel}</AlertDialogCancel>
          <AlertDialogAction className="min-h-[44px] md:min-h-[36px]" disabled={agreeing} onClick={(e: React.MouseEvent): void => { e.preventDefault(); onAgree(); }}>{CONSENT_COPY.confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
