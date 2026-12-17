/**
 * Why the workspace server refused a WorkspaceTurn request, as the error the port rejects with,
 * and what Settings → Network says about each kind and which way out it offers. Keyed by the
 * whole WorkspaceTurnRefusal union, so a new kind does not compile until it has words. Pure.
 */
import type { WorkspaceTurnRefusal } from 'citadel-workspace-client-ts';

/** A `Refused` answer: the server's kind and its reason, in its words. */
export class TurnRefusedError extends Error {
  readonly refusal: WorkspaceTurnRefusal;

  constructor(refusal: WorkspaceTurnRefusal, reason: string) {
    super(reason);
    this.name = 'TurnRefusedError';
    this.refusal = refusal;
  }
}

/** What went wrong with a request: the server refused it, or no answer came. */
export type TurnFailure = { kind: 'refused'; refusal: WorkspaceTurnRefusal; reason: string } | { kind: 'silent'; message: string };

export function turnFailureOf(error: unknown): TurnFailure {
  if (error instanceof TurnRefusedError) return { kind: 'refused', refusal: error.refusal, reason: error.message };
  return { kind: 'silent', message: error instanceof Error ? error.message : String(error) };
}

/**
 * The way out each kind offers. `try-again`: type the secret again in a form, retry elsewhere;
 * `limit` and `not-found`: read the list again, which shows the limit or the server gone;
 * `permission`: ask an admin.
 */
export type TurnRefusalWay = 'try-again' | 'limit' | 'not-found' | 'permission';

/** The server's reason as a sentence: its reasons start lowercase and carry no full stop. */
export function asSentence(text: string): string {
  const t: string = text.trim();
  const capital: string = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

const CANNOT_MANAGE: string = "You can't manage network settings: your role in this workspace doesn't include it. Ask an admin for the permission.";

export const TURN_REFUSAL_COPY: { readonly [K in WorkspaceTurnRefusal]: { way: TurnRefusalWay; text: (reason: string) => string } } = {
  Permission: { way: 'permission', text: (): string => CANNOT_MANAGE },
  NotForYourRole: { way: 'permission', text: (): string => CANNOT_MANAGE },
  Invalid: { way: 'try-again', text: asSentence },
  NotFound: { way: 'not-found', text: (): string => 'That TURN server is no longer there; someone may have deleted it. Reload the list to see the servers as they are now.' },
  Limit: { way: 'limit', text: (reason: string): string => `${asSentence(reason)} Delete a server you no longer use, then add this one.` },
  NoKey: { way: 'try-again', text: (): string => 'The workspace server has no key to encrypt TURN credentials with, so it cannot store them. Try again, and report it if it keeps happening.' },
  Unreadable: { way: 'try-again', text: (): string => "The workspace server could not open this server's stored credentials. Enter them again, and report it if it keeps happening." },
  NoneConfigured: { way: 'try-again', text: (): string => 'The workspace server had no enabled TURN server to offer. Enable or add one; until then members use Citadel relays.' },
  Internal: { way: 'try-again', text: (): string => 'The workspace server failed while answering and logged why. Try again, and report it if it keeps happening.' },
};

/** The words for a failure; silence is said as the timeout words it. */
export function turnFailureText(failure: TurnFailure): string {
  return failure.kind === 'refused' ? TURN_REFUSAL_COPY[failure.refusal].text(failure.reason) : failure.message;
}

/** The way out for a failure: no answer is tried again. */
export function turnFailureWay(failure: TurnFailure): TurnRefusalWay {
  return failure.kind === 'refused' ? TURN_REFUSAL_COPY[failure.refusal].way : 'try-again';
}
