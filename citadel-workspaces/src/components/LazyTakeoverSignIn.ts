import { lazyDialog } from "./lazy-dialog";
import type { TakeoverSignInProps } from "./TakeoverSignIn";

/** TakeoverSignIn, after this device's own key where it has one (SignInAgain), off the landing critical path: it brings the whole sign-in form, which the previous-sessions bar only needs once a takeover is chosen. */
export const LazyTakeoverSignIn: (props: TakeoverSignInProps) => JSX.Element | null = lazyDialog(
  (): Promise<React.ComponentType<TakeoverSignInProps>> => import("./SignInAgain").then((m) => m.SignInAgain),
  (props: TakeoverSignInProps): boolean => props.request !== null,
);
