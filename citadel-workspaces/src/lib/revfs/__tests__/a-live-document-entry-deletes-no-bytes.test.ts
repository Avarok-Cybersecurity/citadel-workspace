/**
 * A live document's entry in /Documents names no bytes (live-documents.ts). Removing it, or the
 * folder holding it, is a tree edit only: the backend is never asked to delete anything, on
 * either side of the shared storage or in the account's own.
 */
import { describe, expect, it } from 'vitest';
import { ALICE, BOB, createTestService, defaultIntentHandler, getExecuteCalls } from './revfs-service-test-helpers';
import { liveDocumentsIn } from '../live-documents';
import type { RevfsIntent } from '@/types/revfs-intents';
import type { RevfsService } from '../revfs-service';

const deletes = (service: RevfsService): RevfsIntent[] => getExecuteCalls(service).filter((i: RevfsIntent): boolean => i.type === 'backend-delete-file');
const DOC = { id: 'cdoc-plan', title: 'Plan' } as const;

describe('removing a live document entry', () => {
  it('from the shared storage asks no backend to delete bytes', async () => {
    const service: RevfsService = createTestService(defaultIntentHandler());
    await service.placeLiveDocument(ALICE, BOB, DOC, 1);

    expect(await service.removeFileFromPeer(ALICE, BOB, '/Documents/Plan')).toBe(true);

    expect(liveDocumentsIn(await service.getTree(ALICE, BOB))).toEqual([]);
    expect(deletes(service)).toEqual([]);
  });

  it('with its folder asks no backend to delete bytes', async () => {
    const service: RevfsService = createTestService(defaultIntentHandler());
    await service.placeLiveDocument(ALICE, BOB, DOC, 1);

    await service.rmdir(ALICE, BOB, '/Documents');

    expect(deletes(service)).toEqual([]);
  });

  it('from the account\'s own storage asks no backend to delete bytes', async () => {
    const service: RevfsService = createTestService(defaultIntentHandler());
    await service.serverPlaceLiveDocument(ALICE, DOC, 1);

    await service.removeFileFromServer(ALICE, '/Documents/Plan');

    expect(liveDocumentsIn(await service.getServerTree(ALICE))).toEqual([]);
    expect(deletes(service)).toEqual([]);
  });
});
