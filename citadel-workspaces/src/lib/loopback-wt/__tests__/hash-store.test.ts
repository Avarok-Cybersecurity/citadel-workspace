// @vitest-environment node
/** The stored hash set: replaced by announcements only, read per port, refused when malformed. */
import { describe, expect, it } from 'vitest';
import { rememberAnnouncement, storedHashesAmong, storedHashesFor, type HashRecordPort, type StoredHashes } from '../hash-store';

const A: string = 'a'.repeat(64);
const B: string = 'b'.repeat(64);

function memory(initial: unknown = undefined): HashRecordPort & { value: () => unknown } {
  let v: unknown = initial;
  return { read: async (): Promise<unknown> => v, write: async (r: StoredHashes): Promise<void> => { v = r; }, value: (): unknown => v };
}

describe('the stored hashes', () => {
  it('are none until an announcement is remembered', async () => {
    expect(await storedHashesFor(memory(), 22345)).toEqual([]);
  });

  it('are replaced whole by each announcement: a retired hash is dropped', async () => {
    const m: ReturnType<typeof memory> = memory();
    await rememberAnnouncement(m, 22345, [A, B], 1);
    expect(await storedHashesFor(m, 22345)).toEqual([A, B]);
    await rememberAnnouncement(m, 22345, [B], 2);
    expect(await storedHashesFor(m, 22345)).toEqual([B]);
  });

  it('belong to one port', async () => {
    const m: ReturnType<typeof memory> = memory();
    await rememberAnnouncement(m, 22345, [A], 1);
    expect(await storedHashesFor(m, 22346)).toEqual([]);
  });

  it('are found with the port they were announced on, when it is one of the ports asked', async () => {
    const m: ReturnType<typeof memory> = memory();
    await rememberAnnouncement(m, 32345, [A], 1);
    expect(await storedHashesAmong(m, [12345, 22345, 32345])).toEqual({ port: 32345, hashes: [A] });
    expect(await storedHashesAmong(m, [12345, 22345])).toBeNull();
  });

  it('refuse to store a list the agent could not have sent', async () => {
    const m: ReturnType<typeof memory> = memory();
    for (const bad of [[], [A, B, A], ['short'], [A.toUpperCase()]]) await expect(rememberAnnouncement(m, 22345, bad, 1)).rejects.toThrow();
    expect(m.value()).toBeUndefined();
  });

  it('read nothing from a record this version cannot read', async () => {
    for (const bad of [null, 'x', { v: 2, port: 22345, hashes: [A], savedAtMs: 1 }, { v: 1, port: 22345, hashes: ['nope'], savedAtMs: 1 }, { v: 1, port: '22345', hashes: [A], savedAtMs: 1 }]) {
      expect(await storedHashesFor(memory(bad), 22345)).toEqual([]);
    }
  });
});
