/**
 * ClaimNewFeatures resolves with the kernel's show_update, never with a guess: a refusal rejects
 * with its reason, except an older server's, which does not know the request and so has nothing
 * new to show.
 *
 * Doubled: the send (the wire) and the inbound event, as every write-gate test here does; the
 * request, the gate and the parsing are the production ones.
 */
import { describe, expect, it, vi } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import type { WorkspaceProtocolRequest } from 'citadel-workspace-client-ts';
import { claimNewFeatures, parseShowUpdate } from '../new-features';
import type { ProtocolSender } from '../workspace-operations';

type Sender = ProtocolSender & { sent: WorkspaceProtocolRequest[] };

/** A sender whose server answers with `responses`. */
function sender(responses: unknown[]): Sender {
  const sent: WorkspaceProtocolRequest[] = [];
  return {
    sent,
    currentCid: 7n,
    sendProtocolRequest: vi.fn(async (request: WorkspaceProtocolRequest): Promise<void> => {
      sent.push(request);
      for (const response of responses) setTimeout(() => eventEmitter.emit('workspace:raw-response', response), 0);
    }),
  };
}

const OLDER_SERVER: string = 'Invalid command. Failed serde_json deserialization: unknown variant `ClaimNewFeatures`, expected one of `GetWorkspace` at line 1 column 31';

describe('ClaimNewFeatures', () => {
  it.each([true, false])('sends the claim and resolves with show_update %s', async (show_update: boolean) => {
    const s: Sender = sender([{ NewFeatures: { show_update } }]);
    expect(await claimNewFeatures(s)).toBe(show_update);
    expect(s.sent).toEqual(['ClaimNewFeatures']);
  });

  it('an older server that does not know the request has nothing new', async () => {
    expect(await claimNewFeatures(sender([{ Error: OLDER_SERVER }]))).toBe(false);
  });

  it('any other refusal rejects with its reason', async () => {
    await expect(claimNewFeatures(sender([{ Error: 'whether there is anything new could not be read or recorded: disk' }]))).rejects.toThrow('disk');
  });

  it('reads show_update only when it is a boolean', () => {
    expect(parseShowUpdate({ show_update: true })).toBe(true);
    for (const other of [null, {}, { show_update: 'true' }, 'NewFeatures']) expect(parseShowUpdate(other)).toBeNull();
  });
});
