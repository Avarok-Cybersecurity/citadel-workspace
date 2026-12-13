/**
 * The agent's pairing requests (citadel-internal-service-types/src/device_pairing.rs), and the
 * one place their wire names live: when the bindings change, this file changes and nothing else.
 *
 * Blobs cross the agent's wire as base64url text and the drop box as bytes; this module turns
 * one into the other, so the flows only ever hold bytes.
 */
import { fromBase64Url, toBase64Url } from '@/lib/passkey/bytes';
import type { SessionSecuritySettings } from '@/lib/security-utils';
import type { DeviceJoined, InternalServiceRequest, InternalServiceResponse } from 'citadel-workspace-client-ts';
import { askAgent, awaitAnswer, tellAgent, AgentRefusal, type Answer, type Ask, type Fields, type RefusalKind } from './agent-ask';

const FAILURE: string = 'DevicePairingFailure';
/** A variant name of the agent's generated response type. */
type ResponseVariant = InternalServiceResponse extends infer R ? (R extends unknown ? keyof R & string : never) : never;
const HANDOVER_PROOF = 'handover_proof_b64' as const satisfies keyof DeviceJoined;
/** `DeviceJoinBegin`'s fields as the agent's bindings declare them, the request id aside. */
type JoinBeginFields = Omit<Extract<InternalServiceRequest, { DeviceJoinBegin: unknown }>['DeviceJoinBegin'], 'request_id'>;
/**
 * This browser's push wake key (push/pairing-wake-key.ts), offered with the join so the
 * certificate the approving device seals names it; null where no push can ever reach it.
 */
export type WakeKeyPort = () => Promise<Uint8Array | null>;
/** After `DeviceJoined` the agent signs the device in under the same request id. */
const CONNECT_ANSWERS = ['ConnectSuccess', 'ConnectFailure', 'SessionAlreadyActive'] as const satisfies readonly ResponseVariant[];

/**
 * The words for the refusals a person can act on: the SDK's error 694 (DeviceSignInNeedsMoreFactors,
 * citadel_io error/code.rs), the server's one-live-session refusal (session_manager.rs
 * SESSION_ALREADY_CONNECTED), and the agent's for an account of that name held here already
 * (requests/device_pairing/enrol.rs). Matched on the code and on its text, as either may reach the page.
 */
export function pairingRefusalKind(message: string): RefusalKind {
  if (/\b694\b|needs its password and a security key|DeviceSignInNeedsMoreFactors/i.test(message)) return 'policy-needs-key';
  if (/Session Already Connected|SESSION_ALREADY_CONNECTED/i.test(message)) return 'signed-in-elsewhere';
  if (/already holds an account/i.test(message)) return 'account-already-here';
  return 'refused';
}

export interface JoinOffer { pairingId: string; qrText: string; offer: Uint8Array; digestHex: string }
/**
 * `DeviceJoined`, with the address as the page names it. `handoverProof`: when `primary`, the new
 * primary's signed proof (`handover_proof_b64`), which the old primary needs before it gives up
 * the root; null otherwise.
 */
export type Joined = Pick<DeviceJoined, 'cid' | 'username' | 'primary'> & { serverAddress: string; handoverProof: Uint8Array | null };
/** Enrolled by its grant; `signedIn` settles once the agent's sign-in under the same id has. */
export interface Enrolled { joined: Joined; signedIn: Promise<void> }
/** `signInWindow`: the app a sign-in window signs in for (it becomes no device); null for a device. */
export interface ApproveAnswer { pairingId: string; shortCode: string; hello: Uint8Array; deviceLabel: string; signInWindow: string | null }
export interface SealedGrant { grant: Uint8Array; deviceIdHex: string }

/** What the new device asks of its agent. */
export interface JoiningAgent {
  begin: (label: string, tenantOrigin: string) => Promise<JoinOffer>;
  hello: (pairingId: string, hello: Uint8Array) => Promise<string>;
  confirm: (pairingId: string) => Promise<void>;
  decline: (pairingId: string) => Promise<void>;
  grant: (pairingId: string, grant: Uint8Array) => Promise<Enrolled>;
}

/** What the device holding the identity asks of its agent. */
export interface ApprovingAgent {
  begin: (qrText: string, offer: Uint8Array, handover: boolean) => Promise<ApproveAnswer>;
  /** Seals the grant: only ever called after the person said the codes match. */
  confirm: (pairingId: string) => Promise<SealedGrant>;
  decline: (pairingId: string) => Promise<void>;
  /** Hands the root over only on `proof` the agent verifies; a refusal leaves the root here. */
  handoverComplete: (pairingId: string, proof: Uint8Array) => Promise<string>;
}

function bytesOf(fields: Fields, name: string): Uint8Array {
  const bytes: Uint8Array | null = typeof fields[name] === 'string' ? fromBase64Url(fields[name] as string) : null;
  if (bytes === null || bytes.length === 0) throw new AgentRefusal(`the agent's ${name} is not base64url`, 'refused');
  return bytes;
}

const text = (fields: Fields, name: string): string => String(fields[name] ?? '');

/** A primary is only ever made with the proof the old primary needs: one without it is refused (bytesOf). */
function joinedOf(a: Fields): Joined {
  if (typeof a.cid !== 'bigint') throw new AgentRefusal('the agent named no account', 'refused');
  const primary: boolean = a.primary === true;
  return {
    cid: a.cid, username: text(a, 'username'), serverAddress: text(a, 'server_addr'), primary,
    handoverProof: primary ? bytesOf(a, HANDOVER_PROOF) : null,
  };
}

/**
 * `securitySettings`: the ones the sign-in form holds, as a password sign-in sends them.
 * `signInWindow`: the app a sign-in window (the consent pop-up) signs in for, which its code commits
 * to and the approver is shown; null for a device the account keeps.
 */
export function joiningAgent(ask: Ask, securitySettings: SessionSecuritySettings, wakeKey: WakeKeyPort, signInWindow: string | null): JoiningAgent {
  return {
    begin: async (label: string, tenantOrigin: string): Promise<JoinOffer> => {
      const key: Uint8Array | null = await wakeKey();
      const fields: JoinBeginFields = { label, tenant_origin: tenantOrigin, wake_key_b64: key === null ? null : toBase64Url(key), sign_in_window: signInWindow };
      const a: Fields = await askAgent(ask, 'DeviceJoinBegin', fields, 'DeviceJoinOffer', FAILURE);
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
    grant: async (pairingId: string, grant: Uint8Array): Promise<Enrolled> => {
      const requestId: string = crypto.randomUUID();
      const signedIn: { answer: Promise<Answer>; stop: () => void } = awaitAnswer(ask, requestId, CONNECT_ANSWERS, 'DeviceJoinGrant');
      let joined: Joined;
      try {
        joined = joinedOf(await askAgent(ask, 'DeviceJoinGrant', {
          pairing_id: pairingId, grant_b64: toBase64Url(grant),
          // As a password sign-in's Connect sends it (auth-operations): the server's pre-shared key
          // is a register-time choice, and an enrolled device signs in with its grant instead.
          session_security_settings: securitySettings, server_password: null,
        }, 'DeviceJoined', FAILURE, requestId));
      } catch (error) {
        signedIn.stop();
        const _dropped: Promise<Answer | undefined> = signedIn.answer.catch((): undefined => undefined);
        throw error;
      }
      const outcome: Promise<void> = signedIn.answer.then((o: Answer): void => {
        if (o.variant !== 'ConnectFailure') return;
        const message: string = String(o.fields.message ?? 'the sign-in was refused');
        throw new AgentRefusal(message, ask.kindOf(message));
      });
      return { joined, signedIn: outcome };
    },
  };
}

export function approvingAgent(ask: Ask, cid: bigint): ApprovingAgent {
  return {
    begin: async (qrText: string, offer: Uint8Array, handover: boolean): Promise<ApproveAnswer> => {
      const a: Fields = await askAgent(ask, 'DeviceApproveBegin', { cid, qr_text: qrText, offer_b64: toBase64Url(offer), handover }, 'DeviceApproveShortCode', FAILURE);
      // The agent's None arrives as undefined (serde-wasm-bindgen), so anything but text is a device.
      const signInWindow: string | null = typeof a.sign_in_window === 'string' ? a.sign_in_window : null;
      return { pairingId: text(a, 'pairing_id'), shortCode: text(a, 'short_code'), hello: bytesOf(a, 'hello_b64'), deviceLabel: text(a, 'device_label'), signInWindow };
    },
    confirm: async (pairingId: string): Promise<SealedGrant> => {
      const a: Fields = await askAgent(ask, 'DeviceApproveConfirm', { cid, pairing_id: pairingId, codes_match: true }, 'DeviceApproveGrant', FAILURE);
      return { grant: bytesOf(a, 'grant_b64'), deviceIdHex: text(a, 'device_id_hex') };
    },
    decline: (pairingId: string): Promise<void> => tellAgent(ask, 'DeviceApproveConfirm', { cid, pairing_id: pairingId, codes_match: false }),
    handoverComplete: async (pairingId: string, proof: Uint8Array): Promise<string> => {
      const body: Fields = { cid, pairing_id: pairingId, proof_b64: toBase64Url(proof) };
      const a: Fields = await askAgent(ask, 'DeviceHandoverComplete', body, 'DeviceHandedOver', FAILURE);
      return text(a, 'device_id_hex');
    },
  };
}
