import type { JSX } from 'react';
import { Input } from '@/components/ui/input';
import { PasswordAccountField } from '@/components/ui/password-account-field';

/** What the staging password opens; it belongs to no account (password-account-field.tsx). */
const STAGING_PASSWORD_ACCOUNT: string = 'Citadel staging';

export interface StagingPasswordFieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
}

/**
 * The staging password, typed instead of solving the human check (onboarding/staging-proof.ts).
 * Shown by ReviewStep on the staging deployment only. The value lives in the step's state and
 * nowhere else; it is hashed with the page's salt and only the hash is sent. Not in a <form>, so
 * no browser submits it, and not offered to a password manager as a sign-in.
 */
export function StagingPasswordField({ value, onChange, disabled }: StagingPasswordFieldProps): JSX.Element {
  return (
    <div className="mt-4">
      <PasswordAccountField account={STAGING_PASSWORD_ACCOUNT} />
      <label htmlFor="staging-password" className="mb-2 block text-sm font-medium text-foreground">
        Staging password
      </label>
      <Input
        id="staging-password"
        data-testid="staging-password"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby="staging-password-hint"
      />
      <p id="staging-password-hint" className="mt-1 text-xs text-muted-foreground">
        For testing on staging: the password passes the human check in its place. Leave it empty to use the check above.
      </p>
    </div>
  );
}
