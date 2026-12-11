/**
 * The sign-in another window's or an ended session asks for: this device's own key first when it
 * has one for the account, then the form (TakeoverSignIn).
 */
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { getWorkspacePath } from '@/lib/workspace-navigation';
import { OwnKeyFirst } from './sign-in/OwnKeyFirst';
import { TakeoverSignIn, type TakeoverSignInProps } from './TakeoverSignIn';

export function SignInAgain({ request, onClose }: TakeoverSignInProps): JSX.Element {
  const navigate: NavigateFunction = useNavigate();
  if (request?.kind !== 'signed-out' || request.server === null) return <TakeoverSignIn request={request} onClose={onClose} />;
  return (
    <OwnKeyFirst key={`${request.username}@${request.server}`} username={request.username} server={request.server} onCancel={onClose}
      onSignedIn={(): void => { onClose(); void navigate(getWorkspacePath()); }}>
      {(notice: string | null): JSX.Element => <TakeoverSignIn request={notice === null ? request : { ...request, notice }} onClose={onClose} />}
    </OwnKeyFirst>
  );
}
