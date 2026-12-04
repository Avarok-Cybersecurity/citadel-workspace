/**
 * The agent's pairing requests (citadel-internal-service-types/src/device_pairing.rs), and the
 * one place their wire names live: when the bindings change, this file changes and nothing else.
 *
 * Blobs cross the agent's wire as base64url text and the drop box as bytes; this module turns
 * one into the other, so the flows only ever hold bytes.
 */
import { fromBase64Url, toBase64Url } from '@/lib/passkey/bytes';
import type { SessionSecuritySettings } from '@/lib/security-utils';
import type { InternalServiceResponse } from 'citadel-workspace-client-ts';
import { askAgent, awaitAnswer, tellAgent, AgentRefusal, type Answer, type Ask, type Fields, type RefusalKind } from './agent-ask';

const FAILURE: string = 'DevicePairingFailure';
/** A variant name of the agent's generated response type. */
type ResponseVariant = InternalServiceResponse extends infer R ? (R extends unknown ? keyof R & string : never) : never;
/** After `DeviceJoined` the agent signs the device in under the same request id. */
const CONNECT_ANSWERS = ['ConnectSuccess', 'ConnectFailure', 'SessionAlreadyActive'] as const satisfies readonly ResponseVariant[];

/**
 * The SDK's words for the two refusals a person can act on: error 694 (DeviceSignInNeedsMoreFactors,
 * citadel_io error/code.rs) and the server's one-live-session refusal (session_manager.rs
 * SESSION_ALREADY_CONNECTED). Matched on the code and on its text, as either may reach the page.
 */
export function pairingRefusalKind(message: string): RefusalKind {
  if (/\b694\b|needs its password and a security key|DeviceSignInNeedsMoreFactors/i.test(message)) return 'policy-needs-key';
  if (/Session Already Connected|SESSION_ALREADY_CONNECTED/i.test(message)) return 'signed-in-elsewhere';
  return 'refused';
}

export interface JoinOffer { pairingId: string; qrText: string; offer: Uint8Array; digestHex: string }
export interface Joined { cid: bigint; username: string; serverAddress: string; primary: boolean }
export interface ApproveAnswer { pairingId: string; shortCode: string; hello: Uint8Array; deviceLabel: string }
export interface SealedGrant { grant: Uint8Array; deviceIdHex: string }

/** What the new device asks of its agent. */
export interface JoiningAgent {
  begin: (label: string, tenantOrigin: string) => Promise<JoinOffer>;
  hello: (pairingId: string, hello: Uint8Array) => Promise<string>;
  confirm: (pairingId: string) => Promise<void>;
  decline: (pairingId: string) => Promise<void>;
  grant: (pairingId: string, grant: Uint8Array) => Promise<Joined>;
}

/** What the device holding the identity asks of its agent. */
export interface ApprovingAgent {
  begin: (qrText: string, offer: Uint8Array, handover: boolean) => Promise<ApproveAnswer>;
  /** Seals the grant: only ever called after the person said the codes match. */
  confirm: (pairingId: string) => Promise<SealedGrant>;
  decline: (pairingId: string) => Promise<void>;
  handoverComplete: (pairingId: string) => Promise<string>;
}

function bytesOf(fields: Fields, name: string): Uint8Array {
  const bytes: Uint8Array | null = typeof fields[name] === 'string' ? fromBase64Url(fields[name] as string) : null;
  if (bytes === null || bytes.length === 0) throw new AgentRefusal(`the agent's ${name} is not base64url`, 'refused');
  return bytes;
}

const text = (fields: Fields, name: string): string => String(fields[name] ?? '');

/** `securitySettings`: the ones the sign-in form holds, as a password sign-in sends them. */
export function joiningAgent(ask: Ask, securitySettings: SessionSecuritySettings): JoiningAgent {
  return {
    begin: async (label: string, tenantOrigin: string): Promise<JoinOffer> => {
      const a: Fields = await askAgent(ask, 'DeviceJoinBegin', { label, tenant_origin: tenantOrigin }, 'DeviceJoinOffer', FAILURE);
      return { pairingId: text(a, 'pairing_id'), qrText: text(a, 'qr_text'), offer: bytesOf(a, 'offer_b64'), digestHex: text(a, 'digest_hex') };
    },
    hello: async (pairingId: string, hello: Uint8Array): Promise<string> => {
      const a: Fields = await askAgent(ask, 'DeviceJoinHello', { pairing_id: pairingId, hello_b64: toBase64Url(hello) }, 'DeviceJoinShortCode', FAILURE);
      return text(a, 'short_code');
    },
    confirm: async (pairingId: string): Promise<void> => {
      await askAgent(ask, 'DeviceJoinConfirm', { pairing_id: pairingId, codes_match: true }, 'DeviceJoinConfirmed', FAILURE);
    },
    decline: (pairingId: string): Promise<void> => tellAgent(ask, 'DeviceJoinConfirm', { pairing_id: pairingId, codes_match: false }),
    grant: async (pairingId: string, grant: Uint8Array): Promise<Joined> => {
      const requestId: string = crypto.randomUUID();
      const signedIn = awaitAnswer(ask, requestId, CONNECT_ANSWERS, 'DeviceJoinGrant');
      let a: Fields;
      try {
        a = await askAgent(ask, 'DeviceJoinGrant', {
          pairing_id: pairingId, grant_b64: toBase64Url(grant),
          // As a password sign-in's Connect sends it (auth-operations): the server's pre-shared key
          // is a register-time choice, and an enrolled device signs in with its grant instead.
          session_security_settings: securitySettings, server_password: null,
        }, 'DeviceJoined', FAILURE, requestId);
      } catch (error) {
        signedIn.stop();
        const _dropped: Promise<Answer | undefined> = signedIn.answer.catch((): undefined => undefined);
        throw error;
      }
      if (typeof a.cid !== 'bigint') throw new AgentRefusal('the agent named no account', 'refused');
      const joined: Joined = { cid: a.cid, username: text(a, 'username'), serverAddress: text(a, 'server_addr'), primary: a.primary === true };
      const outcome: Answer = await signedIn.answer;
      if (outcome.variant === 'ConnectFailure') {
        const message: string = String(outcome.fields.message ?? 'the sign-in was refused');
        throw new AgentRefusal(message, ask.kindOf(message));
      }
      return joined;
    },
  };
}

export function approvingAgent(ask: Ask, cid: bigint): ApprovingAgent {
  return {
    begin: async (qrText: string, offer: Uint8Array, handover: boolean): Promise<ApproveAnswer> => {
      const a: Fields = await askAgent(ask, 'DeviceApproveBegin', { cid, qr_text: qrText, offer_b64: toBase64Url(offer), handover }, 'DeviceApproveShortCode', FAILURE);
      return { pairingId: text(a, 'pairing_id'), shortCode: text(a, 'short_code'), hello: bytesOf(a, 'hello_b64'), deviceLabel: text(a, 'device_label') };
    },
    confirm: async (pairingId: string): Promise<SealedGrant> => {
      const a: Fields = await askAgent(ask, 'DeviceApproveConfirm', { cid, pairing_id: pairingId, codes_match: true }, 'DeviceApproveGrant', FAILURE);
      return { grant: bytesOf(a, 'grant_b64'), deviceIdHex: text(a, 'device_id_hex') };
    },
    decline: (pairingId: string): Promise<void> => tellAgent(ask, 'DeviceApproveConfirm', { cid, pairing_id: pairingId, codes_match: false }),
    handoverComplete: async (pairingId: string): Promise<string> => {
      const a: Fields = await askAgent(ask, 'DeviceHandoverComplete', { cid, pairing_id: pairingId }, 'DeviceHandedOver', FAILURE);
      return text(a, 'device_id_hex');
    },
  };
}
