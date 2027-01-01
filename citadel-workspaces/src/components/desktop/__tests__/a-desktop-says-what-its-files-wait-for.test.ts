/** Why nothing can be made on a desktop: each wait by its own name, and "checking" only while the server is asked. */
import { describe, expect, it } from 'vitest';
import type { StorageHere } from '@/lib/desktop/desk-files';
import { CHECKING, OFFERED, offerOf, SERVER_STORAGE_CHECKING, SERVER_STORAGE_OFF } from '@/lib/revfs/storage-offer';
import { PLACE_UNKNOWN, READING, storageOf } from '../use-desk-folder';
import type { RevfsNode } from '@/types/revfs-types';

const TREE: RevfsNode = { name: '/', type: 'directory', path: '/', children: [], createdAt: 1, updatedAt: 1 };
const off = (why: string): StorageHere => ({ kind: 'off', why });

describe('the files of a desktop', () => {
  it('can be made once the server takes them, they are read and the folder is known', () => {
    expect(storageOf({ storageOffer: OFFERED, error: null, tree: TREE }, '/Desktop/Ops')).toEqual({ kind: 'ready' });
  });
  it('wait for the server only while it has not answered', () => {
    expect(storageOf({ storageOffer: CHECKING, error: null, tree: null }, '/Desktop/Ops')).toEqual(off(SERVER_STORAGE_CHECKING));
    expect(storageOf({ storageOffer: OFFERED, error: null, tree: TREE }, null)).toEqual(off(PLACE_UNKNOWN));
    expect(storageOf({ storageOffer: OFFERED, error: null, tree: null }, '/Desktop/Ops')).toEqual(off(READING));
  });
  it('are refused in the server\'s own words', () => {
    expect(storageOf({ storageOffer: offerOf(false, SERVER_STORAGE_OFF), error: null, tree: null }, null)).toEqual(off(SERVER_STORAGE_OFF));
  });
});
