/**
 * The sign-in for a session another browser window holds.
 *
 * The session can be opened here too, both windows staying live: that is
 * offered first (OpenHereToo), with moving it as the alternative. Moving it
 * opens the ordinary sign-in form with the username filled in, told to take the
 * session (`moveHere`) rather than join it as the form otherwise would: the agent
 * re-points a live session only for a Connect that proves the account's sign-in
 * (connect.rs, sign_in/proof.rs), whose SessionAlreadyActive path then claims and
 * opens the workspace.
 *
 * An account the agent no longer holds has nothing to join or move, and one it has open with no
 * window on it has no other window to speak of: both go straight to that same sign-in form,
 * saying why. For the second the form joins the session the agent has (join-live-session.ts).
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { NavigateFunction } from 'react-router';
import { Login } from './Login';
import { SignInDialog } from './sign-in/SignInDialog';
import { OpenHereToo } from './OpenHereToo';
import { useToast } from '@/hooks/use-toast';
import { postAuthSetup } from '@/lib/post-auth-setup';
import { getWorkspacePath } from '@/lib/workspace-navigation';
import { toastError } from '@/lib/toast-helpers';
import { describeFailure } from '@/lib/failure-message';
import type { SignInRequest } from '@/lib/sessions/sign-in-request';

export interface TakeoverSignInProps {
  /** The account to sign in as and why, or null when no sign-in is open. */
  request: SignInRequest | null;
  onClose: () => void;
}

type Way = 'join' | 'move';

export function TakeoverSignIn({ request, onClose }: TakeoverSignInProps): JSX.Element | null {
  const navigate: NavigateFunction = useNavigate();
  const { toast } = useToast();
  const [way, setWay] = useState<Way>('join');
  const username: string | null = request?.username ?? null;

  // Each new request is offered joining first.
  useEffect((): void => { setWay('join'); }, [username]);

  if (request === null) return null;
  if (request.kind === 'held-elsewhere' && way === 'join') {
    return <OpenHereToo username={request.username} onClose={onClose} onMoveInstead={() => setWay('move')} />;
  }

  const finish = async (cid: string): Promise<void> => {
    onClose();
    try {
      await postAuthSetup(BigInt(cid));
      void navigate(getWorkspacePath());
    } catch (error) {
      toastError(toast, 'Could not open the workspace', describeFailure(error, 'Sign in again to continue.'));
    }
  };

  return (
    <Login
      initialUsername={request.username}
      notice={request.kind === 'held-elsewhere' ? undefined : request.notice}
      scope={request.kind === 'held-elsewhere' ? undefined : request.server ?? undefined}
      moveHere={request.kind === 'held-elsewhere'}
      onNext={(cid: string) => { void finish(cid); }}
      onCancel={onClose}
      Frame={SignInDialog}
    />
  );
}
