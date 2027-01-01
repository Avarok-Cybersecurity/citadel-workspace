/**
 * The consent asked once before first use (03 §3.7, 10 §10.7; 20 §20.1): of a workspace's servers, of
 * a person's connection, or of the records a server keeps of where this account connects. Whoever
 * handles the traffic can see where it goes, and the dialog says so at the moment it matters. Where
 * records would be kept it also offers to turn them off. Agreeing is recorded by the agent
 * (lib/vpn/consent.ts agreeAction), never by the page.
 */
import { useRef } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { CONSENT_COPY, ACTION_COPY } from '@/lib/vpn/copy';
import { daysOf } from '@/lib/vpn/records';
import { RECORDS_COPY } from '@/lib/vpn/records-copy';
import type { ConsentSubject } from '@/lib/vpn/consent';

export interface VpnConsentDialogProps {
  subject: ConsentSubject | null;
  agreeing: boolean;
  onAgree: () => void;
  onRecordsOff: () => void;
  onCancel: () => void;
  /** Where "Choose another" goes once the dialog is gone. */
  chooser: React.RefObject<HTMLSelectElement>;
}

interface Said { title: string; body: readonly string[]; agree: string; cancel: string; records: boolean }

function said(subject: ConsentSubject): Said {
  const { confirm, cancel } = CONSENT_COPY;
  if (subject.kind === 'workspace') return { title: CONSENT_COPY.workspaceTitle(subject.workspace), body: [CONSENT_COPY.workspace(subject.workspace)], agree: confirm, cancel, records: false };
  if (subject.kind === 'records') {
    return { title: RECORDS_COPY.consentTitle(subject.name), body: [RECORDS_COPY.consent(subject.name, subject.days)], agree: RECORDS_COPY.goOnWith(subject.name), cancel: ACTION_COPY.chooseAnother, records: true };
  }
  const days: number | null = daysOf(subject.records);
  const kept: readonly string[] = days === null ? [] : [`${RECORDS_COPY.consentTitle(subject.name)} ${RECORDS_COPY.consent(subject.name, days)}`];
  return { title: CONSENT_COPY.personTitle(subject.name), body: [CONSENT_COPY.person(subject.name), ...kept], agree: confirm, cancel, records: days !== null };
}

const BUTTON: string = 'h-auto min-h-[44px] max-w-full whitespace-normal break-words md:min-h-[36px]';

export function VpnConsentDialog({ subject, agreeing, onAgree, onRecordsOff, onCancel, chooser }: VpnConsentDialogProps): JSX.Element {
  const choosing: React.MutableRefObject<boolean> = useRef<boolean>(false);
  const words: Said | null = subject === null ? null : said(subject);
  const closed = (e: Event): void => {
    if (!choosing.current) return;
    choosing.current = false;
    e.preventDefault();
    chooser.current?.focus();
  };
  return (
    <AlertDialog open={words !== null} onOpenChange={(open: boolean): void => { if (!open) onCancel(); }}>
      {words !== null && (
        <AlertDialogContent data-testid="vpn-consent" onCloseAutoFocus={closed}>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">{words.title}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-[8px] break-words">{words.body.map((text: string): JSX.Element => <p key={text}>{text}</p>)}</div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-wrap gap-[8px] sm:space-x-0">
            <AlertDialogCancel className={BUTTON} disabled={agreeing} onClick={(): void => { choosing.current = subject?.kind === 'records'; }}>{words.cancel}</AlertDialogCancel>
            {words.records && <Button type="button" variant="outline" className={BUTTON} disabled={agreeing} onClick={onRecordsOff}>{RECORDS_COPY.offForMe}</Button>}
            <AlertDialogAction className={BUTTON} disabled={agreeing} onClick={(e: React.MouseEvent): void => { e.preventDefault(); onAgree(); }}>{words.agree}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
