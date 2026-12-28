import { describe, expect, it } from 'vitest';
import type { AccountRecord, InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import type { SealedSecretStorage } from '@/lib/sealed-secret';
import { changesSessions, sealedSessions } from '../page-sessions-wiring';

const SESSION: AccountRecord = { key: { KeptSession: { cid: 18_000_000_000_000_000_007n } }, generation: { lease: 3n, seq: 1n }, bytes: new TextEncoder().encode('the credential') };

type Memory = SealedSecretStorage & { all: Map<string, unknown> };

function memory(): Memory {
  const all: Map<string, unknown> = new Map();
  return { all, get: async (key) => all.get(key), put: async (key, value): Promise<void> => { all.set(key, value); }, delete: async (key): Promise<void> => { all.delete(key); } };
}

describe('what a page keeps of its sessions', () => {
  it('reads back as it was, and is nowhere in the clear', async () => {
    const storage: Memory = memory();
    await sealedSessions(storage).save([SESSION]);
    const [back]: readonly AccountRecord[] = await sealedSessions(storage).load();
    expect([back.key, back.generation]).toEqual([SESSION.key, SESSION.generation]);
    expect(new TextDecoder().decode(new Uint8Array(back.bytes as Uint8Array))).toBe('the credential');
    const stored: string = [...storage.all.values()].flatMap((v) => Object.values(v as object)).map((v) => new TextDecoder().decode(v as ArrayBuffer)).join('');
    expect(stored).not.toContain('credential');
  });

  it('has a small number as a bigint too', async () => {
    const storage: Memory = memory();
    await sealedSessions(storage).save([{ ...SESSION, key: { KeptSession: { cid: 7n } } }]);
    expect((await sealedSessions(storage).load())[0].key).toEqual({ KeptSession: { cid: 7n } });
  });

  it('leaves nothing sealed once there is no session', async () => {
    const storage: Memory = memory();
    await sealedSessions(storage).save([SESSION]);
    await sealedSessions(storage).save([]);
    expect([...storage.all.keys()]).toEqual(['agent-sessions:key']);
    expect(await sealedSessions(storage).load()).toEqual([]);
  });

  it('is looked at again when an account signs in or out, not when a contact leaves', () => {
    const said = (kind: string, body: object): boolean => changesSessions({ [kind]: body } as unknown as InternalServiceResponse);
    expect(said('ConnectSuccess', { cid: 1n })).toBe(true);
    expect(said('DisconnectNotification', { cid: 1n, peer_cid: undefined })).toBe(true);
    expect(said('DisconnectNotification', { cid: 1n, peer_cid: 2n })).toBe(false);
    expect(said('MessageNotification', { cid: 1n })).toBe(false);
  });
});
