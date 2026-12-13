/**
 * What the consent pop-up needs from the outside world, as ports (SBIO): the workspace's attempt
 * endpoint, a fresh sign-in through the pop-up's own in-page agent, and the ExternalApps requests on
 * that one connection. consent-flow.ts drives them; consent-agent.ts and attempt-endpoint.ts are
 * the real ones.
 */
import type { ExternalAppsRequest, ExternalAppsResponse } from './wire-types';

export type AttemptAnswer =
  | { readonly ok: true; readonly attempt: string }
  | { readonly ok: false; readonly reason: string; readonly detail: string };

export interface AttemptEndpoint {
  /** `POST /.citadel/oauth/attempt` with the link's query, unchanged (contract §2.2). */
  open(query: string): Promise<AttemptAnswer>;
}

/**
 * What the person typed: a password, or a passkey (the agent then asks for a touch), and this
 * attempt's human-check token: null when the workspace asks for none (useAdmissionGate `take`).
 */
export interface ConsentCredentials {
  readonly username: string;
  readonly password: string | null;
  readonly passkey: boolean;
  readonly admissionToken: string | null;
}

/** A refusal is the error the sign-in forms act on (lib/connection/connect-refusal.ts). */
export type SignInAnswer =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: Error };

/**
 * The pop-up's own agent and its one connection. `signIn` always authenticates with credentials
 * and opens a new connection (it never claims, resumes or reuses a session); `ask` uses that
 * connection only; `end` signs it out and stops the agent.
 */
export interface ConsentSession {
  signIn(credentials: ConsentCredentials): Promise<SignInAnswer>;
  ask(request: ExternalAppsRequest): Promise<ExternalAppsResponse>;
  end(): Promise<void>;
}

export interface ConsentBackend {
  readonly attempts: AttemptEndpoint;
  readonly session: ConsentSession;
}
