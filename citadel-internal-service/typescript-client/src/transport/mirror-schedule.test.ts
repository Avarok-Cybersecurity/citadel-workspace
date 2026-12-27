/**
 * The mirror schedule over scripted ports and a hand-driven timer: when a mirror runs, that only
 * one runs at a time, what the caller is told, and what `stop` ends. The mirror itself is
 * handover.test.ts's; the agents' rules are tested in Rust.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMirroring, type MirrorResult, type MirrorTimer } from './mirror-schedule.js';
import type { HandoverPort } from './handover.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { WriterLease } from '../types/WriterLease.js';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 10_000n };
const LANDED: MirrorResult = { lease: LEASE, leftOut: [], notProved: [], holds: null, keptOwn: [], unsentApart: [] };
const SCHEDULE = { firstAfterMs: 5_000, intervalMs: 5_000, leaseTtlMs: 15_000n };

/** A timer the test fires by hand: what is pending, and at what delay. */
function manualTimer(): MirrorTimer & { pending: { run: () => void; ms: number }[]; cleared: number } {
    const timer = {
        pending: [] as { run: () => void; ms: number }[],
        cleared: 0,
        set(run: () => void, ms: number) {
            const entry = { run, ms };
            timer.pending.push(entry);
            return entry;
        },
        clear(handle: unknown) {
            const at = timer.pending.indexOf(handle as { run: () => void; ms: number });
            if (at >= 0) { timer.pending.splice(at, 1); timer.cleared += 1; }
        },
    };
    return timer;
}

function fire(timer: ReturnType<typeof manualTimer>): void {
    const next = timer.pending.shift();
    assert.ok(next, 'a mirror is scheduled');
    next.run();
}

/** The installed agent and the standby, answering every export and import; `gate` holds them. */
function agents(opts: { fail?: boolean; gate?: Promise<void> } = {}): { installed: HandoverPort; standby: HandoverPort; asked: number } {
    const state = { asked: 0 };
    const answer = async (kind: 'export' | 'import'): Promise<InternalServiceResponse> => {
        state.asked += 1;
        await opts.gate;
        if (opts.fail) return { HandoverFailure: { cid: 0n, reason: 'Store', message: 'disk', request_id: null } };
        return kind === 'export'
            ? { AccountRecordsExported: { cid: 0n, records: { lease: LEASE, records: [] }, request_id: null } }
            : { AccountRecordsImported: { cid: 0n, lease: LEASE, written: [], request_id: null } };
    };
    return {
        installed: { request: async (r) => answer('ExportAccountRecords' in r ? 'export' : 'import') },
        standby: { request: async () => answer('import') },
        get asked() { return state.asked; },
    };
}

const settle = () => new Promise((r) => setImmediate(r));

describe('mirror schedule', () => {
    // Control: drop the interval-below-TTL check → the first case starts instead of throwing.
    it('refuses an interval that is not shorter than the lease, or not a positive whole number of ms', () => {
        const { installed, standby } = agents();
        const start = (intervalMs: number, leaseTtlMs: bigint) =>
            startMirroring(installed, standby, { firstAfterMs: intervalMs, intervalMs, leaseTtlMs }, () => {}, manualTimer());
        assert.throws(() => start(15_000, 15_000n), RangeError);
        assert.throws(() => start(20_000, 15_000n), RangeError);
        assert.throws(() => start(0, 15_000n), RangeError);
        assert.throws(() => start(1.5, 15_000n), RangeError);
        assert.throws(() => start(Number.NaN, 15_000n), RangeError);
    });

    it('mirrors once per interval and reports the lease each mirror renewed', async () => {
        const timer = manualTimer();
        const a = agents();
        const told: MirrorResult[] = [];
        startMirroring(a.installed, a.standby, SCHEDULE, (r) => told.push(r), timer);
        assert.deepEqual(timer.pending.map((p) => p.ms), [5_000]);
        assert.equal(a.asked, 0, 'nothing mirrors before the first interval');
        fire(timer);
        await settle();
        assert.deepEqual(told, [LANDED]);
        assert.deepEqual(timer.pending.map((p) => p.ms), [5_000]);
    });

    it('mirrors at once where the caller has not, and keeps to the interval after', async () => {
        const timer = manualTimer();
        const a = agents();
        startMirroring(a.installed, a.standby, { ...SCHEDULE, firstAfterMs: 0 }, () => {}, timer);
        assert.deepEqual(timer.pending.map((p) => p.ms), [0]);
        fire(timer);
        await settle();
        assert.deepEqual(timer.pending.map((p) => p.ms), [5_000]);
        for (const firstAfterMs of [-1, 0.5, 5_001]) {
            assert.throws(() => startMirroring(a.installed, a.standby, { ...SCHEDULE, firstAfterMs }, () => {}, timer), RangeError);
        }
    });

    // Control: schedule the next mirror before awaiting this one → a timer is pending mid-mirror.
    it('runs one mirror at a time: the next is scheduled only once this one has settled', async () => {
        const timer = manualTimer();
        let release!: () => void;
        const a = agents({ gate: new Promise<void>((r) => { release = r; }) });
        startMirroring(a.installed, a.standby, SCHEDULE, () => {}, timer);
        fire(timer);
        await settle();
        assert.equal(timer.pending.length, 0, 'no second mirror is scheduled while one runs');
        release();
        await settle();
        assert.equal(timer.pending.length, 1);
    });

    it('reports a failed mirror to the caller and keeps mirroring', async () => {
        const timer = manualTimer();
        const a = agents({ fail: true });
        const told: MirrorResult[] = [];
        startMirroring(a.installed, a.standby, SCHEDULE, (r) => told.push(r), timer);
        fire(timer);
        await settle();
        assert.equal(told.length, 1);
        assert.ok('error' in told[0]!);
        assert.equal(timer.pending.length, 1);
    });

    it('comes at once when asked, and after the one under way when asked during it, then at the interval again', async () => {
        const timer = manualTimer();
        let release: () => void = () => {};
        const a = agents({ gate: new Promise<void>((resolve) => { release = resolve; }) });
        const mirroring = startMirroring(a.installed, a.standby, SCHEDULE, () => {}, timer);
        mirroring.soon();
        assert.deepEqual(timer.pending.map((p) => p.ms), [0]);
        fire(timer);
        mirroring.soon();
        assert.equal(timer.pending.length, 0, 'one at a time');
        release();
        await settle();
        assert.deepEqual(timer.pending.map((p) => p.ms), [0]);
        fire(timer);
        await settle();
        assert.deepEqual(timer.pending.map((p) => p.ms), [5_000]);
        mirroring.stop();
        mirroring.soon();
        assert.equal(timer.pending.length, 0);
    });

    // Control: make `stop` only set the flag → the pending timer is not cleared.
    it('stop ends the schedule: the pending mirror is cancelled, and one in flight reports nothing', async () => {
        const timer = manualTimer();
        const idle = agents();
        startMirroring(idle.installed, idle.standby, SCHEDULE, () => {}, timer).stop();
        assert.equal(timer.pending.length, 0);
        assert.equal(timer.cleared, 1);

        let release!: () => void;
        const busy = agents({ gate: new Promise<void>((r) => { release = r; }) });
        const told: MirrorResult[] = [];
        const mirroring = startMirroring(busy.installed, busy.standby, SCHEDULE, (r) => told.push(r), timer);
        fire(timer);
        mirroring.stop();
        release();
        await settle();
        assert.deepEqual(told, []);
        assert.equal(timer.pending.length, 0);
    });
});
