/** The rule alone, on a clock the test turns. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AgentLiveness, checkedLivenessPolicy, type AgentLivenessPolicy } from './agent-liveness.js';

// Test policy (PCND): round numbers, distinct so that mixing two up fails.
const POLICY: AgentLivenessPolicy = { quietMs: 100, answerMs: 50, graceMs: 20 };

function watched() {
    let now = 0;
    let timer: { due: number; run: () => void } | null = null;
    const seen = { asked: 0, dead: [] as string[] };
    const liveness = new AgentLiveness(POLICY, {
        ask: () => { seen.asked += 1; },
        dead: (reason) => { seen.dead.push(reason); },
        after: (ms, run) => {
            const mine = { due: now + ms, run };
            timer = mine;
            return () => { if (timer === mine) timer = null; };
        },
    });
    const pass = (ms: number): void => {
        const end = now + ms;
        while (timer !== null && timer.due <= end) {
            const { due, run } = timer;
            now = due;
            timer = null;
            run();
        }
        now = end;
    };
    return { liveness, seen, pass, waiting: () => timer !== null };
}

describe('agent liveness', () => {
    it('asks an agent that has said nothing, and calls it dead when it does not answer', () => {
        const { liveness, seen, pass } = watched();
        liveness.start();
        pass(99);
        assert.equal(seen.asked, 0);
        pass(1);
        assert.equal(seen.asked, 1);
        pass(69);
        assert.deepEqual(seen.dead, []);
        pass(1);
        assert.deepEqual(seen.dead, ['no answer in 70 ms']);
    });

    it('never asks an agent that keeps talking', () => {
        const { liveness, seen, pass } = watched();
        liveness.start();
        for (let i = 0; i < 20; i += 1) { pass(60); liveness.heard(); }
        assert.equal(seen.asked, 0);
    });

    it('takes any frame as the answer, and asks again only after the next silence', () => {
        const { liveness, seen, pass } = watched();
        liveness.start();
        pass(100);
        liveness.heard();
        pass(50 + 99);
        assert.equal(seen.asked, 1);
        pass(1);
        assert.equal(seen.asked, 2);
        assert.deepEqual(seen.dead, []);
    });

    it('spares an agent whose answer is read only after the deadline, as on a page that was suspended', () => {
        const { liveness, seen, pass } = watched();
        liveness.start();
        pass(100 + 50);
        liveness.heard();
        pass(20);
        assert.deepEqual(seen.dead, []);
    });

    it('asks at once when told to, once', () => {
        const { liveness, seen, pass } = watched();
        liveness.start();
        pass(10);
        liveness.askNow();
        liveness.askNow();
        assert.equal(seen.asked, 1);
        pass(70);
        assert.equal(seen.dead.length, 1);
    });

    it('does not count what it heard before the question as the answer', () => {
        const { liveness, seen, pass } = watched();
        liveness.start();
        liveness.heard();
        liveness.askNow();
        pass(70);
        assert.equal(seen.dead.length, 1);
    });

    it('asks nothing of an agent that is still starting', () => {
        const { liveness, seen, waiting } = watched();
        liveness.askNow();
        assert.equal(seen.asked, 0);
        assert.equal(waiting(), false);
    });

    it('asks nothing once stopped', () => {
        const { liveness, seen, pass, waiting } = watched();
        liveness.start();
        liveness.stop();
        liveness.askNow();
        assert.equal(waiting(), false);
        pass(1000);
        assert.equal(seen.asked, 0);
    });

    it('refuses a policy with a bound missing or not positive', () => {
        assert.throws(() => checkedLivenessPolicy(undefined), /liveness\.quietMs/);
        assert.throws(() => checkedLivenessPolicy({ ...POLICY, answerMs: 0 }), /liveness\.answerMs/);
        assert.throws(() => checkedLivenessPolicy({ ...POLICY, graceMs: Number.NaN }), /liveness\.graceMs/);
        assert.equal(checkedLivenessPolicy(POLICY), POLICY);
    });
});
