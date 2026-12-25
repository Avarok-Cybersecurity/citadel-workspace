/**
 * A password field with no username field beside it is kept by the browser against no account,
 * or the wrong one, and the browser logs a warning for each. So every file that draws one also
 * draws the account: a visible username field, or the shared hidden one (PasswordAccountField).
 *
 * Read from the source: the next form is written by someone who has not seen this file.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC: string = join(__dirname, '../../..');
const PASSWORD_INPUT: RegExp = /type=(?:"password"|\{[^}]*["']password["'][^}]*\})|["']password["'] : type\b|: ["']password["']\)\s*: type\b/;
const NAMES_ACCOUNT: RegExp = /<PasswordAccountField\b|autoComplete="username"/;

/** A password field on its own, drawn inside the form of the file that names the account. */
const DRAWN_BY: Readonly<Record<string, string>> = {
  'components/LoginPasswordField.tsx': 'components/Login.tsx',
  'components/WorkspaceMasterPasswordField.tsx': 'components/WorkspaceInitializationModal.tsx',
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): string[] => {
    if (entry.name === '__tests__') return [];
    const path: string = join(dir, entry.name);
    return entry.isDirectory() ? sources(path) : path.endsWith('.tsx') ? [path] : [];
  });
}

const read = (path: string): string => readFileSync(join(SRC, path), 'utf8');
const withPassword: string[] = sources(SRC).map((p: string) => relative(SRC, p)).filter((p: string) => PASSWORD_INPUT.test(read(p)));

describe('a password field names its account', () => {
  it('finds the password forms there are', () => {
    expect(withPassword).toEqual(expect.arrayContaining([
      'components/JoinFormFields.tsx', 'components/LoginPasswordField.tsx', 'components/OpenHereTooForm.tsx',
      'components/ServerConnect.tsx', 'components/security/PskDialog.tsx', 'components/sign-in/StepUpDialog.tsx',
    ]));
    expect(withPassword.length).toBeGreaterThanOrEqual(11);
  });

  it.each(withPassword)('%s', (path: string) => {
    expect(read(DRAWN_BY[path] ?? path)).toMatch(NAMES_ACCOUNT);
  });
});
