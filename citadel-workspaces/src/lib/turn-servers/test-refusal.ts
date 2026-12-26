/**
 * Why this device's agent would not test a TURN server, in words an admin can act on, keyed by
 * the whole TurnTestRefusal union so a new refusal does not compile until it has its own. Pure.
 */
import type { TurnTestRefusal } from 'citadel-internal-service-wasm-client';

export type TurnTestRefusalKind = Extract<TurnTestRefusal, string> | keyof Extract<TurnTestRefusal, object>;

export function refusalKind(refusal: TurnTestRefusal): TurnTestRefusalKind {
  if (typeof refusal === 'string') return refusal;
  if ('NoCredentials' in refusal) return 'NoCredentials';
  const unhandled: never = refusal;
  return unhandled;
}

const REFUSAL_COPY: { readonly [K in TurnTestRefusalKind]: string } = {
  // The agent inside a page cannot open sockets to a TURN server.
  Unsupported: "Testing needs the desktop app. The agent built into this page can't open connections to a TURN server.",
  NotConfigured: "This device's Citadel agent wasn't started with workspace relays, so it can't test. Update or restart the desktop app, then try again.",
  Session: "This tab's session isn't signed in with this device's agent any more. Reload to reconnect, then test again.",
  NoCredentials: "The workspace server didn't give this device's agent the server's credentials.",
};

/** The sentence for a refusal; the server's own words follow where it gave some. */
export function refusalText(refusal: TurnTestRefusal): string {
  const text: string = REFUSAL_COPY[refusalKind(refusal)];
  if (typeof refusal === 'string') return text;
  const reason: string = refusal.NoCredentials.reason.trim();
  return reason.length === 0 ? text : `${text} It said: ${reason}.`;
}
