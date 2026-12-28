/**
 * The mirror's and the giving back's outcomes as connection-trace tokens (bug-report/connection-trace.ts):
 * kinds, class names and counts only, never a message or a CID.
 */
import { HandoverRefusedError, type Mirrored } from 'citadel-internal-service-wasm-client';
import { errorName, failureClass } from '../bug-report/connection-trace';
import type { KeptSessionsBack } from '../mobile-onboarding/kept-sessions-back';

/** Why a mirror failed: the agent's refusal reason, or the error's class and a classified message. */
export function mirrorFailureToken(error: unknown): string {
  if (error instanceof HandoverRefusedError) return `refused:${error.reason}${error.detail === null ? '' : `:${error.detail}`}`;
  const text: string = error instanceof Error ? error.message : String(error);
  return `${errorName(error)}:${failureClass(text)}`;
}

/** `ok`, and how many accounts were left out or not shown, where any were. */
export function mirroredToken({ leftOut, notProved }: Mirrored): string {
  return leftOut.length + notProved.length === 0 ? 'ok' : `ok:left-out:${leftOut.length}:not-shown:${notProved.length}`;
}

/** `given-back:<given>:<held>:<signed out>:<late>`, or the other outcome's kind. */
export function keptSessionsBackToken(back: KeptSessionsBack): string {
  switch (back.kind) {
    case 'given-back':
      return `given-back:${back.given.length}:${back.settled.held.length}:${back.settled.signedOut.length}:${back.settled.late.length}`;
    case 'failed':
      return `failed:${mirrorFailureToken(back.error)}`;
    case 'no-browser-copy':
    case 'not-back-in-time':
      return back.kind;
  }
}
