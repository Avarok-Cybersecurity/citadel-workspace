/**
 * "Open here too": what lets this window join a session another window holds,
 * with both kept live (agent 0.8.6).
 *
 * Asked once per browser: the join earns a token that is kept sealed
 * (lib/sessions/join-token.ts), so the next time this browser opens the
 * session it joins without asking. "Move it here instead" is the older
 * takeover, for a user who wants the other window to stop.
 */
import { useNavigate } from 'react-router-dom';
import type { NavigateFunction } from 'react-router';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useConfirm } from '@/components/shared/confirm-dialog';
import { useDialogOverlay } from '@/hooks/use-dialog-overlay';
import { browserOpenHereToo, openHereToo } from '@/lib/sessions/open-here-too';
import type { JoinProof } from '@/lib/sessions/attach-session';
import { OpenHereTooForm } from './OpenHereTooForm';

export interface OpenHereTooProps {
  username: string;
  onClose: () => void;
  /** The older path: sign in and move the session here, closing it elsewhere. */
  onMoveInstead: () => void;
}

export function OpenHereToo({ username, onClose, onMoveInstead }: OpenHereTooProps): JSX.Element {
  const navigate: NavigateFunction = useNavigate();
  const { toast } = useToast();
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const { ref, dialogProps } = useDialogOverlay({ label: `Open ${username} here too`, onDismiss: onClose });

  const join = async (proof: JoinProof): Promise<void> => {
    await openHereToo(browserOpenHereToo({ navigate, toast, confirm, signInAs: onMoveInstead, signInAgain: onMoveInstead }), username, proof);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" ref={ref} {...dialogProps} data-testid="open-here-too">
      <div className="max-h-full w-full max-w-sm space-y-4 overflow-y-auto rounded-lg border bg-background p-6 shadow-lg">
        <div className="space-y-1">
          <h2 className="text-lg font-medium text-foreground">Open {username} here too</h2>
          <p className="text-sm text-muted-foreground">
            The other window stays signed in. This browser is asked once; after that it joins on its own.
          </p>
        </div>
        <OpenHereTooForm
          username={username}
          join={join}
          submitLabel="Open here too"
          others={(busy: boolean) => (
            <>
              <Button type="button" variant="ghost" className="min-h-[44px]" onClick={onMoveInstead} disabled={busy}>Move it here instead</Button>
              <Button type="button" variant="outline" className="min-h-[44px]" onClick={onClose} disabled={busy}>Cancel</Button>
            </>
          )}
        />
      </div>
    </div>
  );
}
