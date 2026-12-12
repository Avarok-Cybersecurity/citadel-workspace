/** When the conversations a browser kept are moved, and what the page is told of them after. */
import { describe, expect, it, vi } from 'vitest';
import type { HandoverPort, InternalServiceRequest, InternalServiceResponse, KeptConversation, KeptMessagesAnswer, KeptMessagesStep } from 'citadel-internal-service-wasm-client';
import { keptMessagesMover } from '../kept-messages-move';
import type { KeptHistory } from '../../agent-conversations/kept-history';

const WITH_BOB: KeptConversation = { cid: 5n, peer_cid: 7n };

interface World { move: () => Promise<void>; settled: KeptHistory[]; log: string[] }

function world(over: { taken?: boolean; following?: boolean; refuses?: boolean } = {}): World {
  const settled: KeptHistory[] = [];
  const log: string[] = [];
  let kept: KeptConversation[] = [WITH_BOB];
  const answers = (name: string, does: (step: KeptMessagesStep) => KeptMessagesAnswer): HandoverPort => ({
    request: async (request: InternalServiceRequest): Promise<InternalServiceResponse> => {
      if ('ExportAccountRecords' in request) return { AccountRecordsExported: { cid: 0n, request_id: null, records: { lease: null, records: [] } } };
      if ('ImportAccountRecords' in request) return { AccountRecordsImported: { cid: 0n, request_id: null, lease: null, written: [] } } as unknown as InternalServiceResponse;
      if (!('KeptMessages' in request)) throw new Error(`not expected: ${Object.keys(request).join()}`);
      const { step, request_id } = request.KeptMessages;
      log.push(`${name} ${typeof step === 'string' ? step : Object.keys(step)[0]}`);
      return { KeptMessages: { cid: 0n, request_id, answer: does(step) } };
    },
  });
  const sha256: Uint8Array = new Uint8Array([1]);
  const standby: HandoverPort = answers('standby', (step: KeptMessagesStep): KeptMessagesAnswer => {
    if (step === 'List') return { Conversations: kept };
    if ('Read' in step) return { Records: { records: [{ name: 'metadata', value: new Uint8Array([2]) }], sha256 } };
    kept = [];
    return 'Removed';
  });
  const installed: HandoverPort = answers('installed', (): KeptMessagesAnswer => (over.refuses === true ? { Failed: 'the disk is full' } : { Taken: { Merged: { sha256 } } }));
  const move: () => Promise<void> = keptMessagesMover({
    installed, standby, leaseTtlMs: 30_000, taken: (): boolean => over.taken ?? true, following: (): boolean => over.following ?? true,
    settled: (now: KeptHistory): void => { settled.push(now); },
  });
  return { move, settled, log };
}

describe('the conversations this browser kept', () => {
  it('move to an agent that takes them, and none is left here', async () => {
    const w: World = world();
    await w.move();
    expect(w.log).toEqual(['standby List', 'standby Read', 'installed Take', 'standby Remove', 'standby List']);
    expect(w.settled).toEqual([{ until: 'retried', conversations: [] }]);
  });

  it('stay where they are when the agent is from before it took any, and the page is told', async () => {
    const w: World = world({ taken: false });
    await w.move();
    expect(w.log).toEqual(['standby List']);
    expect(w.settled).toEqual([{ until: 'agent-updated', conversations: [WITH_BOB] }]);
  });

  it('stay when the agent could not take them, and the page is told', async () => {
    const warned: ReturnType<typeof vi.spyOn> = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    const w: World = world({ refuses: true });
    await w.move();
    expect(w.settled).toEqual([{ until: 'retried', conversations: [WITH_BOB] }]);
    expect(JSON.stringify(warned.mock.calls)).toContain('the disk is full');
  });

  it('are left alone when the page has left the agent', async () => {
    const w: World = world({ following: false });
    await w.move();
    expect([w.log, w.settled]).toEqual([[], []]);
  });
});
