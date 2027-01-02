/** The picture behind a desktop, kept and read back in records a test owns, one for each person and space. */
import { Blob as BlobWithBytes } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { deskPictures, shrunk, type DeskPictures } from '../desk-picture';

describe('a picture of one\'s own', () => {
  it('comes back for the person and the space it was put behind, and for no other', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    const pictures: DeskPictures = deskPictures({ get: async (key: string): Promise<unknown> => records.get(key), put: async (key: string, value: unknown): Promise<void> => { records.set(key, structuredClone(value)); } });
    await pictures.save(7n, 'room', new BlobWithBytes([new Uint8Array([1, 2, 3])]) as unknown as Blob);
    const kept: Blob | null = await pictures.load(7n, 'room');
    expect(kept?.size).toBe(3);
    expect(await pictures.load(7n, 'other')).toBeNull();
    expect(await pictures.load(8n, 'room')).toBeNull();
  });
  it('is drawn no larger than a screen, in its own shape', () => {
    expect(shrunk(5120, 2880)).toEqual({ w: 2560, h: 1440 });
    expect(shrunk(300, 200)).toEqual({ w: 300, h: 200 });
  });
});
