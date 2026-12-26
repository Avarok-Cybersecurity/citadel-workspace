/**
 * What the operator dashboard shows for each answer (operator-state.ts). Every way of not being
 * the operator reads the same, "not available", so the page cannot tell anyone which it was.
 */
import { describe, expect, it } from 'vitest';
import { duration, probeAdmits, utcTime, viewOfFetch, viewOfSnapshot } from '../operator-state';
import type { OperatorOutcome } from '../operator-port';
import type { OperatorLive } from '../operator-model';
import { SNAPSHOT } from './snapshot-fixture';

const answer = (status: number, body: string = ''): OperatorOutcome => ({ kind: 'answer', status, body });
const NOW: number = Date.parse('2026-12-18T13:05:00Z');

describe('who may see the dashboard', () => {
  it('only a 200 Probe admits', () => {
    expect(probeAdmits(answer(200))).toBe(true);
    expect(probeAdmits({ kind: 'refused', refusal: 'NotAvailable' })).toBe(false);
    expect(probeAdmits(answer(404))).toBe(false);
  });

  it.each([
    ['the agent has no key', { kind: 'refused', refusal: 'NotAvailable' } as OperatorOutcome],
    ['the control plane refuses (its uniform 404)', answer(404, '{"error":"not-found"}')],
  ])('reads as not available when %s', (_: string, outcome: OperatorOutcome) => {
    expect(viewOfSnapshot(outcome)).toEqual({ kind: 'unavailable' });
  });
});

describe('the snapshot', () => {
  it('shows a readable snapshot', () => {
    expect(viewOfSnapshot(answer(200, JSON.stringify(SNAPSHOT)))).toEqual({ kind: 'ready', snapshot: SNAPSHOT });
  });

  it('says why when it cannot', () => {
    expect(viewOfSnapshot({ kind: 'refused', refusal: 'Unreachable' })).toEqual({ kind: 'failed', why: 'The control plane could not be reached.' });
    expect(viewOfSnapshot(answer(503))).toEqual({ kind: 'failed', why: 'The control plane answered 503.' });
    expect(viewOfSnapshot(answer(200, '{}'))).toEqual({ kind: 'failed', why: 'The snapshot could not be read: workspaces is not an object.' });
  });
});

describe('Fetch new', () => {
  it('shows the live figures', () => {
    const live: OperatorLive = { fetched_at_ms: NOW, workspaces: [{ workspace: 'acme', reached: false }] };
    expect(viewOfFetch(answer(200, JSON.stringify({ live })), NOW)).toEqual({ kind: 'fetched', live });
  });

  it('waits as long as the control plane says, and says so when it does not', () => {
    expect(viewOfFetch(answer(429, '{"error":"rate-limited","retry_after_ms":59000}'), NOW)).toEqual({ kind: 'rate-limited', until_ms: NOW + 59000 });
    expect(viewOfFetch(answer(429, ''), NOW)).toEqual({ kind: 'rate-limited', until_ms: null });
  });

  it('fails with why', () => {
    expect(viewOfFetch({ kind: 'refused', refusal: 'Unreachable' }, NOW)).toEqual({ kind: 'failed', why: 'The control plane could not be reached.' });
    expect(viewOfFetch(answer(500), NOW)).toEqual({ kind: 'failed', why: 'The control plane answered 500.' });
  });
});

describe('times', () => {
  it('says the snapshot time in UTC, with the day when it is not today', () => {
    expect(utcTime(Date.parse('2026-12-18T13:00:00Z'), NOW)).toBe('13:00 UTC');
    expect(utcTime(Date.parse('2026-12-17T23:45:00Z'), NOW)).toBe('23:45 UTC, 17 Dec');
  });

  it('says active time briefly', () => {
    expect([duration(42), duration(600), duration(7500)]).toEqual(['42s', '10m', '2h 05m']);
  });
});
