/**
 * The first screen's sign-in form, as the page draws it in the card (FirstScreenCard): a plain
 * sign-in, or one an account link or a saved account's card started, which signs in with this
 * device's own key first when it has one (OwnKeyFirst). Moved out of LandingSteps.tsx when the
 * sign-in stopped being a dialog (owner decision, 2026-12-14). Loaded on its own, off the path every
 * first visit pays for; the card holds the form's silhouette until it arrives.
 */
import { Login } from "@/components/Login";
import { OwnKeyFirst } from "@/components/sign-in/OwnKeyFirst";
import { sessionIsOnServer } from "@/lib/sessions/same-server";
import type { OrphanSessionWithWorkspace } from "@/components/useOrphanSessions";

export interface LandingSignInProps {
  onSignedIn: (cid: string) => void;
  /** The form's Back, to the account cards; undefined where the form is the first thing shown. */
  onCancel: (() => void) | undefined;
  /** Leave a sign-in a link or a card started, for the plain form: the device-key step's Cancel. */
  onLeave: () => void;
  /** Pre-filled by an account link or an account's card; undefined for an ordinary sign-in. */
  username: string | undefined;
  /** The server that link or card named: the sign-in is scoped to it. */
  scope: string | undefined;
  /** The sessions the agent holds now: that account's may come back while the form is open. */
  live: readonly OrphanSessionWithWorkspace[];
  /** Asked for by a press: the first field takes the keyboard. */
  focusOnOpen: boolean;
}

export function LandingSignIn({ onSignedIn, onCancel, onLeave, username, scope, live, focusOnOpen }: LandingSignInProps): JSX.Element {
  const isBack: boolean = username !== undefined && scope !== undefined
    && live.some((session: OrphanSessionWithWorkspace): boolean => session.username === username && sessionIsOnServer(session, scope));
  const form = (notice: string | null): JSX.Element => (
    <Login onNext={onSignedIn} onCancel={onCancel} focusOnOpen={focusOnOpen} initialUsername={username} scope={scope} notice={notice ?? undefined} resumeRecovery isBack={isBack} />
  );
  if (username === undefined || scope === undefined) return form(null);
  return (
    <OwnKeyFirst username={username} server={scope} onSignedIn={onSignedIn} onCancel={onLeave}>{form}</OwnKeyFirst>
  );
}

export default LandingSignIn;
