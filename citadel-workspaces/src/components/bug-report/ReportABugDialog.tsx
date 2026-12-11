/**
 * "Report a Bug" from the account menu: one question, one button. What goes with the text is said
 * under the field (menu-report.ts). The text is kept, here and through closing the dialog, until the
 * control plane says it stored the report.
 */
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { gatherMenuReport } from '@/lib/bug-report/gather';
import { MENU_FIELDS, disclosure } from '@/lib/bug-report/menu-report';
import { MAX_NOTE_CHARS } from '@/lib/bug-report/report-model';
import { bugReportsPath, sendReport, type SendOutcome } from '@/lib/bug-report/send';
import { ReportSent } from './ReportSent';

export interface ReportABugDialogProps {
  readonly open: boolean;
  /** Gets the focus back on closing; this dialog has no trigger of its own to return it to. */
  readonly opener: HTMLElement | undefined;
  readonly onClose: () => void;
}

type NotSent = 'too-many' | 'paused' | 'not-stored';

/** What each refusal means to someone whose text is still in front of them. */
const NOT_SENT: { readonly [K in NotSent]: string } = {
  'too-many': 'Your report was not sent: too many reports came in this hour. Your text is kept here. Try again later.',
  paused: 'Your report was not sent: reports are paused right now. Your text is kept here. Try again later.',
  'not-stored': 'Your report was not sent. Your text is still here. Check your connection, then submit it again.',
};

const whyNot = (status: number | null): NotSent => (status === 429 ? 'too-many' : status === 503 ? 'paused' : 'not-stored');

export function ReportABugDialog({ open, opener, onClose }: ReportABugDialogProps): JSX.Element {
  const returnTo: React.MutableRefObject<HTMLElement | undefined> = useRef<HTMLElement | undefined>(opener);
  if (open) returnTo.current = opener;
  const [text, setText] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [outcome, setOutcome] = useState<SendOutcome | null>(null);

  const close = (): void => {
    onClose();
    // A sent report is done with: the next opening is a new one.
    if (outcome?.kind === 'sent') setOutcome(null);
  };
  const submit = async (): Promise<void> => {
    setSending(true);
    setOutcome(null);
    const result: SendOutcome = await sendReport(fetch.bind(window), bugReportsPath(document), gatherMenuReport(text));
    if (result.kind === 'sent') setText('');
    setOutcome(result);
    setSending(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next: boolean): void => { if (!next) close(); }}>
      <DialogContent
        data-testid="report-a-bug-dialog"
        onCloseAutoFocus={(event: Event): void => { event.preventDefault(); if (returnTo.current?.isConnected === true) returnTo.current.focus(); }}
      >
        <DialogHeader>
          <DialogTitle>Report a bug</DialogTitle>
          <DialogDescription className="sr-only">Goes to Avarok, who makes Citadel. Your workspace admins do not see it.</DialogDescription>
        </DialogHeader>
        {outcome?.kind === 'sent' ? <ReportSent id={outcome.id} onClose={close} /> : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event: React.FormEvent<HTMLFormElement>): void => { event.preventDefault(); void submit(); }}
          >
            <Label htmlFor="report-a-bug-text">Please explain what happened?</Label>
            <Textarea
              id="report-a-bug-text"
              aria-describedby="report-a-bug-disclosure"
              className="min-h-[120px]"
              maxLength={MAX_NOTE_CHARS}
              readOnly={sending}
              value={text}
              onChange={(event: React.ChangeEvent<HTMLTextAreaElement>): void => setText(event.target.value)}
              data-testid="report-a-bug-text"
            />
            <p id="report-a-bug-disclosure" className="text-xs text-muted-foreground" data-testid="report-a-bug-disclosure">{disclosure(MENU_FIELDS)}</p>
            {outcome?.kind === 'refused' && <p role="alert" className="text-sm text-destructive-emphasis" data-testid="report-a-bug-not-sent">{NOT_SENT[whyNot(outcome.status)]}</p>}
            <Button type="submit" className="min-h-[44px]" disabled={sending || text.trim() === ''} aria-busy={sending} data-testid="report-a-bug-submit">
              {sending ? 'Sending…' : 'Submit'}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
