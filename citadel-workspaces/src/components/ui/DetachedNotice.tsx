/**
 * "alice is open in another window": said over the workspace this window was showing, which
 * stays underneath so nothing typed there is lost, with one button to use it here again.
 *
 * A dialog of the same kind as Settings and the rest, so it stands above whichever is open and
 * takes the pointer and the keyboard from it. It closes by being answered, not by Escape: the
 * workspace under it looks signed in and is not.
 *
 * Where no window has the account, nothing is said of one: it asks for the proof at once.
 */
import { useRef, useState } from 'react';
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { OpenHereTooForm } from '@/components/OpenHereTooForm';
import { describeFailure } from '@/lib/failure-message';
import { NOT_BACK_COPY } from '@/lib/sessions/detached';
import type { JoinProof } from '@/lib/sessions/attach-session';

export interface DetachedNoticeProps {
  username: string;
  /** Another window has the account; else none has, and only the proof brings it back. */
  elsewhere: boolean;
  /** Uses the account here again without asking; false when it has to be asked for. */
  reopen: () => Promise<boolean>;
  join: (proof: JoinProof) => Promise<void>;
  leave: () => void;
}

export function DetachedNotice({ username, elsewhere, reopen, join, leave }: DetachedNoticeProps): JSX.Element {
  const [asked, setAsked] = useState<boolean>(false);
  const asking: boolean = asked || !elsewhere;
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const main: React.RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);

  const again = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (!(await reopen())) setAsked(true);
    } catch (e: unknown) {
      // Proving the account is the other way back, so the reason is said where that is asked.
      setError(describeFailure(e, NOT_BACK_COPY));
      setAsked(true);
    } finally {
      setBusy(false);
    }
  };
  const leaveButton = (waiting: boolean): JSX.Element => (
    <Button type="button" variant="ghost" className="min-h-[44px]" onClick={leave} disabled={waiting}>Leave</Button>
  );

  return (
    <AlertDialog open>
      <AlertDialogContent className="max-h-full overflow-y-auto" data-testid="detached-notice"
        onEscapeKeyDown={(e: KeyboardEvent) => e.preventDefault()}
        // An alert dialog starts on its Cancel; this one has the one thing to do.
        onOpenAutoFocus={(e: Event) => { e.preventDefault(); main.current?.focus(); }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{elsewhere ? `${username} is open in another window` : `Confirm it's you to open ${username} again`}</AlertDialogTitle>
          <AlertDialogDescription>
            {!elsewhere
              ? `${username} is still signed in, but this window is not connected to it. New messages do not arrive here until you confirm.`
              : asking
              ? `Confirm it's you to use ${username} here again. The other window stays signed in.`
              : 'This window is no longer connected to it. New messages do not arrive here, and nothing you do here is saved.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {asking ? (
          <OpenHereTooForm username={username} join={join} initialError={error} submitLabel="Use it here again" others={leaveButton} />
        ) : (
          <>
            <AlertDialogFooter className="gap-2">
              {leaveButton(busy)}
              <Button ref={main} type="button" className="min-h-[44px]" onClick={() => { void again(); }} disabled={busy} data-testid="use-here-again">
                Use it here again
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
