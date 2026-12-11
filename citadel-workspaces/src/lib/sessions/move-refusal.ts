import { CREDENTIALS_REFUSED } from '../credential-error-messages';
import { NOT_JOINED_COPY } from './not-joined-copy';

/**
 * The words for a refused "Move it here instead", or null to keep the ordinary ones. The page
 * knows the session is open, and an agent before 0.15.21 refuses a right password where a key
 * opened it, in the words of a wrong one (connect.rs).
 */
export function moveRefusal(error: unknown, moveHere: boolean): string | null {
  if (!moveHere) return null;
  const text: string = error instanceof Error ? error.message : String(error);
  return CREDENTIALS_REFUSED.test(text) ? NOT_JOINED_COPY : null;
}
