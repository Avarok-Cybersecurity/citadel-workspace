/**
 * `GetAppNetUsage` to this device's agent, one question for each installed app: what its web
 * requests moved for this account since the agent started. The agent answers a window only for a
 * session that window holds, so nobody else's figures on the same agent can be asked for.
 */
import type { AppFetchFailure, AppNetUsage, InternalServiceRequest } from 'citadel-internal-service-wasm-client';
import { AgentNotConnectedError } from '@/lib/agent-conversations/agent-not-connected';
import { answerTo } from '@/lib/agent-conversations/sender';
import { requestResponse } from '@/lib/websocket/request-response';
import type { Moved, NetAnswer } from './net-reads';

export type AppNetRequest = Extract<InternalServiceRequest, { GetAppNetUsage: unknown }>;
export interface NetAskDeps {
  readonly send: (request: AppNetRequest, requestId: string) => Promise<void>;
  readonly timeoutMs: number;
  readonly newRequestId: () => string;
}

export const netAsker = (deps: NetAskDeps) => async (cid: bigint, installId: string): Promise<Moved> => {
  const requestId: string = deps.newRequestId();
  const request: AppNetRequest = { GetAppNetUsage: { request_id: requestId, cid, install_id: installId } };
  const usage: AppNetUsage = await requestResponse<AppNetUsage>({
    request, requestId, timeoutMs: deps.timeoutMs, operationName: 'GetAppNetUsage',
    sendRequest: (): Promise<void> => deps.send(request, requestId),
    matcher: {
      matchSuccess: (m: Record<string, unknown>): AppNetUsage | undefined => answerTo(m, 'AppNetUsage', requestId) as AppNetUsage | undefined,
      matchFailure: (m: Record<string, unknown>): string | undefined => { const no: AppFetchFailure | undefined = answerTo(m, 'AppFetchFailure', requestId) as AppFetchFailure | undefined; return no === undefined ? undefined : 'the agent refused to say'; },
    },
  });
  return { sent: Number(usage.bytes_out), received: Number(usage.bytes_in) };
};

export interface NetPorts {
  /** Whether the agent carries apps' requests at all; rejects while there is none to say. */
  readonly serves: () => Promise<boolean>;
  readonly ask: (cid: bigint, installId: string) => Promise<Moved>;
  readonly now: () => number;
}

/** One question for each of `installs`: one that is not answered is null, and the others stand. */
export async function askNet({ serves, ask, now }: NetPorts, account: bigint | null, installs: readonly string[]): Promise<NetAnswer> {
  if (account === null) return { kind: 'missing', why: 'signed-out' };
  try {
    if (!(await serves())) return { kind: 'missing', why: 'older' };
  } catch (error: unknown) {
    return { kind: 'missing', why: error instanceof AgentNotConnectedError ? 'not-connected' : 'silent' };
  }
  const moved: readonly (readonly [string, Moved | null])[] = await Promise.all(installs.map(async (id: string): Promise<readonly [string, Moved | null]> => [id, await ask(account, id).catch((): null => null)]));
  return { kind: 'is', at: now(), moved: new Map(moved) };
}
