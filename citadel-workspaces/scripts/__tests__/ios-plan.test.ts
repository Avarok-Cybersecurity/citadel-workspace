import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error a plain .mjs module shared with the node scripts; it carries no types
import { coverLine, explainUnreachable, pickDevice, planProblems, runProblems } from '../lib/ios-plan.mjs';

interface Box { x: number; y: number; width: number; height: number }
const box = (y: number, height: number): Box => ({ x: 0, y, width: 100, height });
const SCREEN: Box = { x: 0, y: 0, width: 402, height: 874 };

describe('which simulator a name means', () => {
  const devices = {
    'com.apple.CoreSimulator.SimRuntime.iOS-18-2': [{ name: 'iPhone 16', udid: 'old' }],
    'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [{ name: 'iPhone 16', udid: 'new' }, { name: 'iPhone 17 Pro', udid: 'pro' }],
    'com.apple.CoreSimulator.SimRuntime.tvOS-27-0': [{ name: 'iPhone 16', udid: 'tv' }],
  };
  it('is the newest runtime that has it, unless one is asked for', () => {
    expect(pickDevice(devices, 'iPhone 16', null).udid).toBe('new');
    expect(pickDevice(devices, 'iPhone 16', 'iOS 18.2').udid).toBe('old');
  });
  it('says where to look when there is none', () => {
    expect(() => pickDevice(devices, 'iPhone 3G', null)).toThrow(/simctl list devices available/);
  });
});

describe('a plan that cannot be run is refused before a simulator boots', () => {
  it('accepts the plans that ship', () => {
    for (const name of ['typing-first.plan.json', 'typing-first-landscape.plan.json', 'field-above-keyboard.plan.json']) {
      const plan: unknown = JSON.parse(readFileSync(resolve(__dirname, '..', 'ios-driver', name), 'utf8').replace(/\$\{(ORIGIN|URL)\}/g, 'http://127.0.0.1:1').replace(/\$\{\w+\}/g, 'x'));
      expect(planProblems(plan), name).toEqual([]);
    }
  });
  it('names each thing wrong with one', () => {
    const problems: string[] = planProblems({ steps: [
      { tap: 'a', type: 'b' },
      { rotate: 'sideways' },
      { open: 'file:///etc/hosts' },
      { shot: '../outside' },
      { frames: ['Send'], name: 'up', clearOfKeyboard: ['Box'], sameAs: 'never' },
    ] });
    expect(problems).toHaveLength(6);
    expect(problems.join('\n')).toMatch(/step 1: exactly one/);
    expect(problems.join('\n')).toMatch(/clearOfKeyboard names "Box"/);
    expect(problems.join('\n')).toMatch(/sameAs names "never"/);
  });
});

describe('what the keyboard covers', () => {
  const up = { frames: ['Box', 'Send', 'Last'], name: 'up', clearOfKeyboard: ['Box', 'Send'], visible: ['Last'] };
  const result = (frames: Record<string, Box>, extra: object = {}) => ({ index: 0, step: 'frames up', frames, screen: SCREEN, keyboard: box(590, 226), keyboardBar: box(488, 48), ...extra });

  it('starts at the bar Safari puts above the keys, not at the keys', () => {
    expect(coverLine(result({}))).toBe(488);
    expect(coverLine(result({}, { keyboardBar: null }))).toBe(590);
    expect(coverLine(result({}, { keyboard: null, keyboardBar: null }))).toBeNull();
  });
  it('passes a box and a button that end above it, with the last message in view', () => {
    expect(runProblems({ steps: [up] }, [result({ Box: box(358, 44), Send: box(358, 44), Last: box(250, 90) })])).toEqual([]);
  });
  it('fails a box under the bar even though it is above the keys', () => {
    // 500..544 is clear of the keys (590) and under the bar (488): measuring against the keys alone would pass it.
    const problems: string[] = runProblems({ steps: [up] }, [result({ Box: box(500, 44), Send: box(358, 44), Last: box(250, 90) })]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/covers "Box" by 56 pt/);
  });
  it('fails a last message pushed off the top or under the keyboard', () => {
    expect(runProblems({ steps: [up] }, [result({ Box: box(358, 44), Send: box(358, 44), Last: box(-80, 90) })])[0]).toMatch(/"Last" is hidden/);
    expect(runProblems({ steps: [up] }, [result({ Box: box(358, 44), Send: box(358, 44), Last: box(480, 90) })])[0]).toMatch(/"Last" is hidden/);
  });
  it('fails a last message that sits behind the header it was scrolled under', () => {
    // Safari reports a clipped row's frame as if it were drawn: on the iPhone SE the last message read 137..193, behind a header ending at 205.
    const plan = { steps: [{ ...up, frames: [...up.frames, 'Head'], below: 'Head' }] };
    const frames = { Box: box(358, 44), Send: box(358, 44), Last: box(137, 56), Head: box(158, 47) };
    expect(runProblems(plan, [result(frames)])[0]).toMatch(/"Last" is hidden/);
    expect(runProblems({ steps: [up] }, [result(frames)])).toEqual([]);
  });
  it('fails a row that should have stepped aside and is still there', () => {
    const plan = { steps: [{ frames: ['Send'], name: 'up', gone: ['Notifications'] }] };
    expect(runProblems(plan, [result({ Send: box(358, 44) }, { present: ['Notifications'] })])[0]).toMatch(/"Notifications" is still on the page/);
    expect(runProblems(plan, [result({ Send: box(358, 44) }, { present: [] })])).toEqual([]);
  });
  it('does not call it proved when no keyboard came up', () => {
    const problems: string[] = runProblems({ steps: [up] }, [result({ Box: box(358, 44), Send: box(358, 44), Last: box(250, 90) }, { keyboard: null, keyboardBar: null })]);
    expect(problems.join('\n')).toMatch(/no keyboard was on screen/);
  });
  it('fails a leftover gap after the keyboard has gone', () => {
    const plan = { steps: [{ frames: ['Send'], name: 'before' }, { frames: ['Send'], name: 'after', sameAs: 'before' }] };
    const at = (y: number) => ({ index: 0, step: 'frames', frames: { Send: box(y, 44) }, screen: SCREEN });
    expect(runProblems(plan, [at(688), at(689)])).toEqual([]);
    expect(runProblems(plan, [at(688), at(640)])[0]).toMatch(/did not come back.*y 688 -> 640/);
  });
  it('reports a step that failed, a name the page does not have, and a run that stopped short', () => {
    const plan = { steps: [{ tap: 'x' }, { tap: 'y', optional: true }, { frames: ['Gone'], name: 'f' }, { shot: 's' }] };
    const problems: string[] = runProblems(plan, [
      { index: 0, step: 'tap x', error: 'nothing on the page is called "x"' },
      { index: 1, step: 'tap y', error: 'optional, so not a problem' },
      { index: 2, step: 'frames f', frames: {}, missing: ['Gone'], screen: SCREEN },
    ]);
    expect(problems).toHaveLength(2);
    expect(runProblems({ steps: [{ wait: 1 }, { wait: 1 }] }, [{ index: 0, step: 'wait 1' }])[0]).toMatch(/stopped after step 1 of 2/);
  });
});

describe('why a page would be blank, said before the simulator is booted', () => {
  it('says nothing when the page answers', () => {
    expect(explainUnreachable('http://127.0.0.1:5291/', { kind: 'ok' })).toBeNull();
  });
  it('tells a server that is not there from one that cannot answer', () => {
    expect(explainUnreachable('http://127.0.0.1:5291/x', { kind: 'refused' })).toMatch(/nothing is listening on 127\.0\.0\.1:5291/);
    expect(explainUnreachable('http://localhost:5291/x', { kind: 'refused' })).toMatch(/::1/);
    expect(explainUnreachable('http://127.0.0.1:5291/x', { kind: 'silent', detail: '8 s' })).toMatch(/execFileSync or spawnSync/);
    expect(explainUnreachable('http://127.0.0.1:5291/x', { kind: 'status', status: 404 })).toMatch(/answered 404/);
  });
});
