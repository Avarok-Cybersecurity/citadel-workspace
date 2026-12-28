/**
 * This device's certificate, from the agent (`GetDeviceCertificate`): the account's identity
 * vouches for this device and its wake key, and the server stores a push registration only when
 * the certificate names the wake key registered. The device id a registration carries is the
 * certificate's, so the two can never disagree. The one place this agent request is named.
 */
import { requestResponse } from '../websocket/request-response';
import { TIMEOUT } from '../timeout-constants';
import { answerTo, conversationSender, type RequestSender } from '../agent-conversations/sender';
import { browserSignInHere } from '../sessions/sign-in-here';

/** What a registration carries from the certificate. */
export interface PushDeviceCertificate {
  /** The certified device id, 32 lowercase hex characters. */
  deviceId: string;
  /** The certificate, base64url, as the agent encodes it. */
  certificate: string;
}

const FAILURE: string = 'AccountDevicesFailure';

/** The agent vouches for a new wake key once the person has signed in on this page; nothing changed. */
export class SignInNeeded extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignInNeeded';
  }
}

/** Reads the certificate out of the agent's answer; a malformed one is an error, not a guess. */
export function certificateOf(answer: Record<string, unknown>): PushDeviceCertificate {
  const deviceId: unknown = answer.device_id_hex;
  const certificate: unknown = answer.certificate_b64;
  if (typeof deviceId !== 'string' || !/^[0-9a-f]{32}$/.test(deviceId)) throw new Error('the agent named no device id for this device');
  if (typeof certificate !== 'string' || certificate.length === 0) throw new Error('the agent has no certificate for this device');
  return { deviceId, certificate };
}

async function ask<T>(variant: string, body: Record<string, unknown>, success: string, read: (answer: Record<string, unknown>) => T): Promise<T> {
  const send: RequestSender | null = conversationSender();
  if (!send) throw new Error(`${variant}: the websocket service is not ready`);
  const requestId: string = crypto.randomUUID();
  const answered: { read: T } | SignInNeeded = await requestResponse<{ read: T } | SignInNeeded>({
    request: { [variant]: { request_id: requestId, ...body } },
    requestId,
    sendRequest: (request: unknown, id?: string): Promise<void> => send(request as Record<string, unknown>, id),
    timeoutMs: TIMEOUT.SERVER_REQUEST_MS,
    operationName: variant,
    matcher: {
      matchSuccess: (message: Record<string, unknown>): { read: T } | SignInNeeded | undefined => {
        const found: Record<string, unknown> | undefined = answerTo(message, success, requestId);
        if (found) return { read: read(found) };
        const refused: Record<string, unknown> | undefined = answerTo(message, FAILURE, requestId);
        return refused?.reason === 'SignInNeeded' ? new SignInNeeded(String(refused.message)) : undefined;
      },
      matchFailure: (message: Record<string, unknown>): string | undefined => {
        const failed: Record<string, unknown> | undefined = answerTo(message, FAILURE, requestId);
        return failed ? String(failed.message ?? `${variant} failed`) : undefined;
      },
    },
  });
  if (answered instanceof SignInNeeded) throw answered;
  return answered.read;
}

/**
 * The certificate naming `wakeKeyB64`. The primary holds the identity, so it certifies its own
 * wake key now; any other device's certificate was made when it was paired, with the wake key
 * it offered then. Where the agent wants a sign-in for that and this browser holds a token for
 * the account, the token is it; otherwise `SignInNeeded` is thrown, and nobody is asked here.
 */
export async function deviceCertificate(cid: bigint, wakeKeyB64: string): Promise<PushDeviceCertificate> {
  const role: unknown = await ask('GetDeviceStanding', { cid }, 'DeviceStanding', (a: Record<string, unknown>): unknown => a.role);
  if (role === 'Primary') {
    const certify = (): Promise<PushDeviceCertificate> => ask('CertifyWakeKey', { cid, wake_key_b64: wakeKeyB64 }, 'DeviceCertificate', certificateOf);
    return certify().catch(async (error: unknown): Promise<PushDeviceCertificate> => {
      if (error instanceof SignInNeeded && await browserSignInHere.quietly(cid)) return certify();
      throw error;
    });
  }
  return ask('GetDeviceCertificate', { cid }, 'DeviceCertificate', certificateOf);
}

/** This device's certified id, which names its push registration. */
export async function certifiedDeviceId(cid: bigint): Promise<string> {
  return (await ask('GetDeviceCertificate', { cid }, 'DeviceCertificate', certificateOf)).deviceId;
}
