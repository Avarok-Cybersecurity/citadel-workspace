import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';

/** The name the identity's unlock password is kept under: one identity per computer, and it has no username. */
export const IDENTITY_PASSWORD_ACCOUNT: string = 'Citadel identity on this computer';

/**
 * The account a password belongs to, for the browser's password manager and for assistive
 * technology that fills forms: a password field alone in its form is saved against no account,
 * or against the wrong one. The form already says the name in its own words where it matters,
 * so the field is hidden and never focused. `account` is the name the password is kept under:
 * a username, or what the password opens where no username is asked for.
 */
export function PasswordAccountField({ account }: { account: string }): JSX.Element {
  return <input {...WRITING_ASSISTANT_OPT_OUT} type="text" name="username" autoComplete="username" value={account} readOnly hidden tabIndex={-1} data-testid="password-account" />;
}
