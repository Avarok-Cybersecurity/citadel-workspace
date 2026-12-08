/**
 * Setting the session's connection again (WorkspaceService.setConnectionId, which post-auth setup
 * and the connection's own I/O both do as a page loads) says nothing is paired until the server
 * says so again. A request already sent with an id still gets its answer: its frames are held
 * until its pairing frame names one. They used to be dropped, and the request ended with "the
 * server answered, but its answer could not be read" on every sign-in, as the integration suites
 * logged once the Calendar column asked for the installs while the page was still setting up.
 *
 * Real: the capability handler, the frame extraction, the pairing and the apps transport; the
 * sender is the injected I/O boundary, and the test plays the server's frames as bytes.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { encodeWorkspacePayload, type WorkspaceProtocolRequest, type WorkspaceProtocolResponse } from 'citadel-workspace-client-ts';
import { eventEmitter } from '@/lib/event-emitter';
import { extractWorkspaceResponse } from '@/lib/workspace-response-handler/message-extraction';
import { handleGeneratedVariants } from '@/lib/workspace-response-handler/generated-variant-handlers';
import { answerPairing, sha256Hex } from '../answers/answer-pairing';
import { listCatalogue, protocolAppsTransport, serialAppsTransport, type AppsResult } from '../apps-operations';
import type { ProtocolSender } from '../workspace-operations';

interface Sent { request: WorkspaceProtocolRequest; requestId: bigint | null }

function serverPairs(): void {
  const response: WorkspaceProtocolResponse = { ServerCapabilities: {
    allow_server_file_transfer: false, allow_server_revfs_storage: false, max_file_transfer_size_mb: 1n, revfs_storage_quota_mb: 1n, request_ids: true,
  } } as WorkspaceProtocolResponse;
  handleGeneratedVariants(response, { cid: 0, request_id: 'r' } as never);
}

function deliver(response: WorkspaceProtocolResponse): Uint8Array {
  const bytes: Uint8Array = encodeWorkspacePayload({ Response: response });
  const read: WorkspaceProtocolResponse | null = extractWorkspaceResponse({ MessageNotification: { message: bytes, cid: 1n, peer_cid: 0n } });
  if (read !== null) eventEmitter.emit('workspace:raw-response', read);
  return bytes;
}

const settled = (): Promise<void> => new Promise((r: () => void): void => { setTimeout(r, 30); });

afterEach((): void => { answerPairing.setServerPairs(false); });

describe('a paired request outlives its connection being set again', () => {
  it('takes its own answer when the connection is set again while it waits', async () => {
    serverPairs();
    const sent: Sent[] = [];
    const sender: ProtocolSender = { currentCid: 1n, sendProtocolRequest: async (request: WorkspaceProtocolRequest, requestId: bigint | null): Promise<void> => { sent.push({ request, requestId }); } };
    const asked: Promise<AppsResult<unknown>> = listCatalogue(serialAppsTransport(protocolAppsTransport(sender)));
    await settled();
    expect(sent[0]?.requestId).not.toBeNull();
    // What setConnectionId does as the page sets the session up a second time.
    answerPairing.setServerPairs(false);
    const answer: Uint8Array = deliver({ Apps: { Catalogue: { listings: [] } } } as WorkspaceProtocolResponse);
    deliver({ Answered: { request_id: sent[0]?.requestId ?? 0n, digest: await sha256Hex(answer) } });
    expect(await asked).toEqual({ ok: true, value: [] });
  });

  it('takes its own answer when it arrived just before the connection was set again', async () => {
    serverPairs();
    const sent: Sent[] = [];
    const sender: ProtocolSender = { currentCid: 1n, sendProtocolRequest: async (request: WorkspaceProtocolRequest, requestId: bigint | null): Promise<void> => { sent.push({ request, requestId }); } };
    const asked: Promise<AppsResult<unknown>> = listCatalogue(serialAppsTransport(protocolAppsTransport(sender)));
    await settled();
    const answer: Uint8Array = deliver({ Apps: { Catalogue: { listings: [] } } } as WorkspaceProtocolResponse);
    answerPairing.setServerPairs(false);
    deliver({ Answered: { request_id: sent[0]?.requestId ?? 0n, digest: await sha256Hex(answer) } });
    expect(await asked).toEqual({ ok: true, value: [] });
  });

  it('control: with nothing waiting, setting the connection again holds nothing', async () => {
    serverPairs();
    answerPairing.setServerPairs(false);
    const stray: Uint8Array = deliver({ Apps: { Catalogue: { listings: [] } } } as WorkspaceProtocolResponse);
    const waiting: Promise<WorkspaceProtocolResponse | null> = answerPairing.expect(7n).answer;
    deliver({ Answered: { request_id: 7n, digest: await sha256Hex(stray) } });
    expect(await waiting).toBeNull();
  });
});
