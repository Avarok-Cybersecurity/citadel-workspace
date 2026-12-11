/**
 * Which session a page may wait for while the in-page agent signs its kept sessions in again.
 *
 * Every sign-out in this browser removes the account's stored record first or right after, so a
 * selection with no record names an account that was signed out, and waiting for it would hold a
 * real sign-out behind "Opening your workspace".
 */
import { describe, it, expect } from 'vitest';
import { expectedSession, type ExpectedSession } from '../expected-session';
import type { TabUserContext } from '@/lib/tab-context';
import type { StoredSession } from '@/types/session-types';

const record = (username: string, cid?: bigint): StoredSession => ({ username, cid, serverAddress: 'acme.work.example.net', fullName: username, lastConnected: 0 } as StoredSession);
const ALICE: TabUserContext = { selectedUsername: 'alice', selectedServerAddress: '10.0.0.1:12349', selectedCid: 7n };
// The record's host, as the person typed it: the address is shared by every workspace behind an edge.
const EXPECTED: ExpectedSession = { cid: 7n, username: 'alice', server: 'acme.work.example.net' };

describe('the session an in-page agent may bring back', () => {
  it('is the one this tab selected, while this browser still keeps its record', () => {
    expect(expectedSession(ALICE, [record('bob', 8n), record('alice', 7n)])).toEqual(EXPECTED);
    // A record older than its CID is matched by name: waiting is the safe side.
    expect(expectedSession(ALICE, [record('alice')])).toEqual(EXPECTED);
  });

  it('is nothing once that account was signed out or removed in this browser', () => {
    expect(expectedSession(ALICE, [record('bob', 8n)])).toBeNull();
    expect(expectedSession(ALICE, [])).toBeNull();
  });

  it('is the selection when the records could not be read: a failed read is not a sign-out', () => {
    expect(expectedSession(ALICE, null)).toEqual({ ...EXPECTED, server: '10.0.0.1:12349' });
  });

  it('is the only kept account for a tab that remembers none, such as a reopened installed app', () => {
    expect(expectedSession(null, [record('alice', 7n)])).toEqual(EXPECTED);
  });

  it('is nothing when the choice is the person’s, or there is no account', () => {
    expect(expectedSession(null, [record('alice', 7n), record('bob', 8n)])).toBeNull();
    expect(expectedSession(null, [record('alice')])).toBeNull();
    expect(expectedSession(null, [])).toBeNull();
    expect(expectedSession(null, null)).toBeNull();
  });
});
