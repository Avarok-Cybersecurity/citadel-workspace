/**
 * The dashboard's reading of the agent's answer bodies (operator-model.ts): the control plane's
 * snapshot and live shapes are read field by field, and anything else is refused with why.
 */
import { describe, expect, it } from 'vitest';
import { readLive, readSnapshot, retryAfterMs, type Read, type OperatorLive, type OperatorSnapshot } from '../operator-model';
import { SNAPSHOT } from './snapshot-fixture';

describe('the snapshot body', () => {
  it('reads the control plane\'s snapshot as it is', () => {
    expect(readSnapshot(JSON.stringify(SNAPSHOT))).toEqual({ ok: true, value: SNAPSHOT });
  });

  it('keeps a snapshot with no monitor sample yet, and no week of history', () => {
    const r: Read<OperatorSnapshot> = readSnapshot(JSON.stringify({ ...SNAPSHOT, as_of_ms: null }));
    expect(r.ok && r.value.as_of_ms).toBeNull();
    expect(r.ok && r.value.growth.new_accounts_7d).toBeNull();
  });

  it('drops what the dashboard does not show, even if the server sent it', () => {
    const extra: unknown = { ...SNAPSHOT, accounts: { ...SNAPSHOT.accounts, by_workspace: [{ ...SNAPSHOT.accounts.by_workspace[0], display_name: 'Acme Inc' }] } };
    const r: Read<OperatorSnapshot> = readSnapshot(JSON.stringify(extra));
    expect(r.ok && Object.keys(r.value.accounts.by_workspace[0]).sort()).toEqual(['accounts', 'sampled_at_ms', 'tier', 'workspace']);
  });

  it.each([
    ['not JSON', '<html>', 'the answer is not JSON'],
    ['an error body', JSON.stringify({ error: 'not-found' }), 'workspaces is not an object'],
    ['a count as text', JSON.stringify({ ...SNAPSHOT, accounts: { ...SNAPSHOT.accounts, total: '17' } }), 'accounts.total is not a number'],
    ['a list that is not one', JSON.stringify({ ...SNAPSHOT, growth: { ...SNAPSHOT.growth, daily: {} } }), 'daily is not a list'],
  ])('refuses %s, saying why', (_: string, body: string, why: string) => {
    expect(readSnapshot(body)).toEqual({ ok: false, why });
  });
});

describe('the live body', () => {
  const LIVE: { live: OperatorLive } = { live: { fetched_at_ms: 5, workspaces: [
    { workspace: 'acme', reached: true, running: true, connections_now: 2, accounts: 12, peak_connections: 9, active_seconds: 60 },
    { workspace: 'bench', reached: false },
  ] } };

  it('reads reached and unreached workspaces', () => {
    const r: Read<OperatorLive> = readLive(JSON.stringify(LIVE));
    expect(r).toEqual({ ok: true, value: LIVE.live });
  });

  it('refuses a reached workspace without its counts', () => {
    const body: string = JSON.stringify({ live: { fetched_at_ms: 5, workspaces: [{ workspace: 'acme', reached: true }] } });
    expect(readLive(body).ok).toBe(false);
  });
});

describe('a rate-limited answer', () => {
  it('says how long to wait, when it says so sensibly', () => {
    expect(retryAfterMs(JSON.stringify({ error: 'rate-limited', retry_after_ms: 59000 }))).toBe(59000);
    expect(retryAfterMs(JSON.stringify({ retry_after_ms: -1 }))).toBeNull();
    expect(retryAfterMs('nope')).toBeNull();
  });
});
