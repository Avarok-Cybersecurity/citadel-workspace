/**
 * A client from before live document entries cannot draw one, so it must never be given one. It
 * acknowledges a PlaceLiveDocument without applying it (an unknown op); the one other way an
 * entry reaches a peer is a SyncResponse, which carries entries only to a SyncRequest that names
 * the feature, as every client that draws them sends.
 */
import { describe, expect, it } from 'vitest';
import { ALICE, BOB, createTestService, defaultIntentHandler, getExecuteCalls } from './revfs-service-test-helpers';
import { applyPlaceLiveDocument, liveDocumentsIn, placeLiveDocument, snapshotFor } from '../live-documents';
import { createDefaultTree } from '../tree-queries';
import { LIVE_DOCUMENTS_FEATURE, RevfsOpType, type RevfsNode, type RevfsOperation } from '@/types/revfs-types';
import type { RevfsIntent } from '@/types/revfs-intents';
import type { RevfsService } from '../revfs-service';

const request = (features?: readonly string[]): RevfsOperation => ({ op_id: 'q', op_type: RevfsOpType.SyncRequest, path: '/', features, timestamp: 1 });
const withEntry: RevfsNode = placeLiveDocument(createDefaultTree(), { id: 'cdoc-plan', title: 'Plan' }, ALICE, 1).tree;

describe('a SyncResponse', () => {
  it('leaves live documents out for a client that does not name them', () => {
    expect(liveDocumentsIn(snapshotFor(withEntry, request()))).toEqual([]);
    expect(liveDocumentsIn(snapshotFor(withEntry, request(['something-else'])))).toEqual([]);
  });

  it('carries them to a client that does', () => {
    expect(liveDocumentsIn(snapshotFor(withEntry, request([LIVE_DOCUMENTS_FEATURE]))).map((e) => e.id)).toEqual(['cdoc-plan']);
  });

  it('is asked for by this client naming the feature', async () => {
    const service: RevfsService = createTestService(defaultIntentHandler());
    await service.requestSync(ALICE, BOB, 10);
    const sent: RevfsOperation[] = getExecuteCalls(service)
      .flatMap((i: RevfsIntent): RevfsOperation[] => (i.type === 'send-revfs-op' ? [i.operation] : []));
    expect(sent.find((o) => o.op_type === RevfsOpType.SyncRequest)?.features).toEqual([LIVE_DOCUMENTS_FEATURE]);
  });
});

describe('a PlaceLiveDocument', () => {
  const op = (over: Partial<RevfsOperation>): RevfsOperation => ({ ...placeLiveDocument(withEntry, { id: 'cdoc-b', title: 'B' }, BOB, 2).ops[0], ...over });

  it('is refused where it would plant a byte-less file of another type', () => {
    const forged: RevfsOperation = op({});
    expect(applyPlaceLiveDocument(withEntry, { ...forged, metadata: { ...forged.metadata!, fileType: 'text/plain' } })).toBeNull();
    expect(applyPlaceLiveDocument(withEntry, op({ path: '/Shared/B' }))).toBeNull();
    expect(applyPlaceLiveDocument(createDefaultTree(), op({}))).toBeNull();
  });
});
