/**
 * What the pop-up's agent sends and reads, as pure functions over the agent's wire types: the
 * Connect a consent sign-in makes, and the answers it waits for. consent-agent.ts sends them.
 */
import type { FailureReason } from 'citadel-workspace-client-ts';
import type { AgentRequestBody } from '@/types/agent-request';
import { admissionChallengeOf } from '@/lib/admission/refusal';
import { connectRefusal } from '@/lib/connection/connect-refusal';
import { connectFactorFields } from '@/lib/sign-in/factors';
import { getDefaultSecuritySettings, type SessionSecuritySettings } from '@/lib/security-utils';
import { isDeviceKeySignIn, type ConsentSignIn } from './consent-backend';
import type { ExternalAppsResponse } from './wire-types';

/**
 * The server a consent sign-in goes to: the workspace whose host served the pop-up (D2), dialled
 * as the agent dials a hosted workspace (`wss://<host>/`, lib/workspace-address.ts).
 */
export function consentServerAddress(location: { readonly protocol: string; readonly host: string }): string {
  if (location.protocol !== 'https:' && location.protocol !== 'http:') throw new Error(`the consent pop-up cannot sign in from a ${location.protocol} page`);
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/`;
}

/** A typed sign-in's factors, or the enrolled key's (nothing offered) with this attempt's check token. */
function factorsOf(credentials: ConsentSignIn): ReturnType<typeof connectFactorFields> {
  if (isDeviceKeySignIn(credentials)) return { ...connectFactorFields('device-key'), admission_token: credentials.admissionToken };
  return connectFactorFields({ password: credentials.password, securityKey: credentials.passkey, admissionToken: credentials.admissionToken });
}

/**
 * A sign-in on a new connection. `force_login` makes it a fresh authentication, and
 * `resume_lifetime_s: null` asks for no resume credential: nothing this sign-in grants outlives it.
 */
export function consentConnect(requestId: string, serverAddress: string, credentials: ConsentSignIn): { Connect: AgentRequestBody<'Connect'> } {
  const settings: SessionSecuritySettings = getDefaultSecuritySettings();
  return {
    Connect: {
      request_id: requestId,
      username: credentials.username.trim(),
      server_address: serverAddress,
      ...factorsOf(credentials),
      resume_lifetime_s: null,
      connect_mode: { Standard: { force_login: true } },
      // A consent sign-in only answers the consent and carries no media: no datagram channel.
      udp_mode: 'Disabled',
      keep_alive_timeout: null,
      server_password: null,
      session_security_settings: {
        security_level: settings.security_level,
        secrecy_mode: settings.secrecy_mode,
        header_obfuscator_settings: settings.header_obfuscator_settings,
        crypto_params: settings.crypto_params,
      },
    },
  };
}

export type ConnectOutcome =
  | { readonly ok: true; readonly cid: bigint }
  | { readonly ok: false; readonly error: Error };

const refused = (message: string): ConnectOutcome => ({ ok: false, error: new Error(message) });

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/**
 * The answer to the Connect named `requestId` for `username`, or undefined for any other message.
 * A refusal is read as the main sign-in reads it, so an admission refusal carries its check.
 */
export function connectOutcomeOf(message: unknown, requestId: string, username: string): ConnectOutcome | undefined {
  const m: Record<string, unknown> | null = record(message);
  if (m === null) return undefined;
  const success: Record<string, unknown> | null = record(m.ConnectSuccess);
  if (success?.request_id === requestId) {
    // A sign-in that was granted a resume credential anyway is refused: this window keeps none.
    if (success.resume_valid_until_utc !== undefined && success.resume_valid_until_utc !== null) {
      return refused('The workspace granted this sign-in a resume credential, which this window must not hold.');
    }
    if (typeof success.cid !== 'bigint') return refused('The agent reported a sign-in without an account id.');
    return { ok: true, cid: success.cid };
  }
  const failure: Record<string, unknown> | null = record(m.ConnectFailure);
  if (failure?.request_id === requestId) {
    if (typeof failure.cid !== 'bigint') return refused('The agent reported a refusal without an account id.');
    return {
      ok: false,
      error: connectRefusal({
        kind: 'failed',
        cid: failure.cid,
        message: typeof failure.message === 'string' && failure.message !== '' ? failure.message : 'The sign-in failed.',
        // The agent's own enum (FailureReason); connectRefusal reads an unknown one as "reload".
        reasonCode: typeof failure.reason_code === 'string' ? (failure.reason_code as FailureReason) : null,
        challenge: admissionChallengeOf(failure),
      }, username),
    };
  }
  const active: Record<string, unknown> | null = record(m.SessionAlreadyActive);
  if (active?.request_id === requestId) return refused('This window\'s agent already holds a session; reload the window to sign in afresh.');
  return undefined;
}

/** Signs out connection `cid` of this window's agent. */
export const consentDisconnect = (requestId: string, cid: bigint): { Disconnect: { request_id: string; cid: bigint } } =>
  ({ Disconnect: { request_id: requestId, cid } });

/**
 * The answer to the Disconnect named `requestId`: `ended`, or `not-ended` when the agent held no
 * such connection (the pairing's own sign-in opened none) or could not end it, which the Connect
 * after it then reports (SessionAlreadyActive). Undefined for any other message.
 */
export function disconnectAnswerOf(message: unknown, requestId: string): 'ended' | 'not-ended' | undefined {
  const m: Record<string, unknown> | null = record(message);
  if (record(m?.DisconnectNotification)?.request_id === requestId) return 'ended';
  if (record(m?.PeerDisconnectFailure)?.request_id === requestId) return 'not-ended';
  return undefined;
}

/** An ExternalApps answer from a decoded workspace payload, or undefined for anything else. */
export function externalAppsAnswerOf(payload: unknown): ExternalAppsResponse | undefined {
  const response: Record<string, unknown> | null = record(record(payload)?.Response);
  if (response === null) return undefined;
  if ('ExternalApps' in response) return response.ExternalApps as ExternalAppsResponse;
  if (typeof response.Error === 'string') return { Refused: { reason: 'workspace_error', detail: response.Error } };
  return undefined;
}
