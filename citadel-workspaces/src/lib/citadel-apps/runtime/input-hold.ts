/**
 * While the workspace itself asks a person for a secret (AppIdentityDialog.tsx), no app on the
 * page is given what they press, point at or type: every way a person's input reaches an app
 * (mount-steps.ts) asks here first. What is not the person's input, such as a resize or an answer
 * to a call, goes on. Input that arrives meanwhile is dropped, not kept for later.
 */
import type { AppEvent } from '../sdk/generated/AppEvent';

const isPersons = (event: AppEvent): boolean =>
  typeof event === 'object' && ('pointer' in event || 'wheel' in event || 'key' in event || 'activate' in event || 'ui_action' in event);

export class InputHold {
  private readonly holders: Set<symbol> = new Set<symbol>();

  /** Holds the input of every app until the returned release is called; holds may overlap. */
  readonly hold = (): (() => void) => {
    const mine: symbol = Symbol('hold');
    this.holders.add(mine);
    return (): void => { this.holders.delete(mine); };
  };

  /** Whether an app may be given `event` now. */
  readonly allows = (event: AppEvent): boolean => this.holders.size === 0 || !isPersons(event);
}

/** The page's one hold: every app on it, whichever asked. */
export const pageInputHold: InputHold = new InputHold();
