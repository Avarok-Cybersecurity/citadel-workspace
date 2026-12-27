/**
 * leaderClientAgent: a handover request sent on the leader's client, its answer picked off the
 * leader's wire by request_id. The event bus is the real one; the client is a stand-in, since a
 * real one needs the agent's socket.
 */
import { describe, expect, it } from 'vitest';
import type { HandoverPort, InternalServiceRequest, InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { eventEmitter } from '../../event-emitter';
import { LEADER_WIRE_EVENT } from '../leader-inbound-handler';
import { leaderClientAgent } from '../leader-client-agent';

function client(sent: InternalServiceRequest[]): WorkspaceClient {
  return { sendDirectToInternalService: async (r: InternalServiceRequest): Promise<void> => { sent.push(r); } } as unknown as WorkspaceClient;
}

const exportRequest = (id: string): InternalServiceRequest => ({ ExportAccountRecords: { request_id: id, renew_lease_for_ms: null, with_page_values: true, with_file_keys: true, only_kept_sessions: false } });
const leaseAnswer = (id: string): InternalServiceResponse => ({ WriterLeaseState: { cid: 0n, lease: null, request_id: id } }) as InternalServiceResponse;

describe('a handover step on the leader’s client', () => {
  it('sends on the client bound when asked, and takes only the answer carrying its request_id', async () => {
    const sent: InternalServiceRequest[] = [];
    const agent: HandoverPort = leaderClientAgent((): WorkspaceClient => client(sent));
    const answer: Promise<InternalServiceResponse> = agent.request(exportRequest('mine'));
    await Promise.resolve();
    eventEmitter.emit(LEADER_WIRE_EVENT, leaseAnswer('someone-else'));
    eventEmitter.emit(LEADER_WIRE_EVENT, leaseAnswer('mine'));
    expect(await answer).toEqual(leaseAnswer('mine'));
    expect(sent).toEqual([exportRequest('mine')]);
  });

  it('fails at once when the socket is lost, naming the step', async () => {
    const agent: HandoverPort = leaderClientAgent((): WorkspaceClient => client([]));
    const answer: Promise<InternalServiceResponse> = agent.request(exportRequest('lost'));
    eventEmitter.emit('websocket-disconnected', undefined);
    await expect(answer).rejects.toThrow(/ExportAccountRecords failed: the connection to the Citadel agent was lost/);
  });

  it('fails when no client is bound, rather than waiting for one', async () => {
    const agent: HandoverPort = leaderClientAgent((): WorkspaceClient | null => null);
    await expect(agent.request(exportRequest('none'))).rejects.toThrow(/not connected/);
  });
});
