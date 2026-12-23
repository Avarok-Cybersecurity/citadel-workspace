/**
 * This account's Volunteer Mode and its consent to be carried by a volunteer, held by the agent
 * (agent kernel/volunteer): read with `GetVolunteerSettings`, changed with `SetVolunteerSettings`,
 * for the signed-in session `cid`, which only its own windows may ask about.
 */
import type { VolunteerSettings, VolunteerSettingsInfo } from 'citadel-internal-service-wasm-client';
import { requestResponse } from '../websocket/request-response';
import { answerTo, conversationSender, type RequestSender } from '../agent-conversations/sender';
import { TIMEOUT } from '../timeout-constants';

function ask(variant: 'GetVolunteerSettings' | 'SetVolunteerSettings', body: Record<string, unknown>): Promise<VolunteerSettingsInfo> {
  const send: RequestSender | null = conversationSender();
  if (!send) return Promise.reject(new Error(`${variant}: the websocket service is not ready`));
  const requestId: string = crypto.randomUUID();
  return requestResponse<VolunteerSettingsInfo>({
    request: { [variant]: { request_id: requestId, ...body } },
    requestId,
    sendRequest: (request: unknown, id?: string): Promise<void> => send(request as Record<string, unknown>, id),
    timeoutMs: TIMEOUT.LOCALDB_REQUEST_MS,
    operationName: variant,
    matcher: {
      matchSuccess: (m: Record<string, unknown>): VolunteerSettingsInfo | undefined => answerTo(m, 'VolunteerSettings', requestId) as VolunteerSettingsInfo | undefined,
      matchFailure: (m: Record<string, unknown>): string | undefined => {
        const failed: Record<string, unknown> | undefined = answerTo(m, 'VolunteerSettingsFailure', requestId);
        return failed === undefined ? undefined : String(failed.message);
      },
    },
  });
}

/** What the agent holds for session `cid`. */
export function readVolunteerSettings(cid: bigint): Promise<VolunteerSettingsInfo> {
  return ask('GetVolunteerSettings', { cid });
}

/** Saves `settings` for session `cid` and applies them; resolves with what the agent then holds. */
export function saveVolunteerSettings(cid: bigint, settings: VolunteerSettings): Promise<VolunteerSettingsInfo> {
  return ask('SetVolunteerSettings', { cid, settings });
}
