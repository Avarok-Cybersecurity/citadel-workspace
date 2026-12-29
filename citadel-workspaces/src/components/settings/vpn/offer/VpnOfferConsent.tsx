/** Asked before anybody new may use the account's connection: their traffic leaves under its address (03 §3.7). */
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { CONSENT_COPY } from '@/lib/vpn/copy';
import type { NewlyLetIn } from '@/lib/vpn/offer';
import { offerConsent } from '@/lib/vpn/offer-copy';

interface Props {
  whom: NewlyLetIn | null;
  workspace: string;
  onAgree: () => void;
  onCancel: () => void;
}

export function VpnOfferConsent({ whom, workspace, onAgree, onCancel }: Props): JSX.Element {
  const said: ReturnType<typeof offerConsent> | null = whom === null ? null : offerConsent(whom, workspace);
  return (
    <AlertDialog open={said !== null} onOpenChange={(open: boolean): void => { if (!open) onCancel(); }}>
      <AlertDialogContent data-testid="vpn-offer-consent">
        <AlertDialogHeader>
          <AlertDialogTitle>{said?.title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{said?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-[44px] md:min-h-[36px]">{CONSENT_COPY.cancel}</AlertDialogCancel>
          <AlertDialogAction className="min-h-[44px] md:min-h-[36px]" onClick={onAgree}>{said?.confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
