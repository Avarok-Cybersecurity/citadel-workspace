// @vitest-environment node
/**
 * The designer's edits (lib/push/wake-rules-edit.ts) on the real core's defaults: each gives a
 * new rule set the core still reads, leaves the old one as it was, and refuses a set the worker
 * would read as none at all.
 */
import { describe, expect, it } from 'vitest';
import { coreOf, type WakeDisplayCore, type WakeRules } from '../wake-display';
import { withKind, withKindShown, withSender } from '../wake-rules-edit';
import { wakeDisplayScope } from './wake-display-real';

const core: WakeDisplayCore = coreOf(wakeDisplayScope());
const before: string = JSON.stringify(core.DEFAULT_RULES);

describe('the designer\'s edits', () => {
  it('change one kind and leave the rest, and the old set, as they were', () => {
    const off: WakeRules = withKind(core.DEFAULT_RULES, 'Call', { details: false });
    const named: WakeRules = withKindShown(off, 'Basic', 'header', true);
    expect(named.kinds.Call.details).toBe(false);
    expect(named.kinds.Basic.show).toEqual({ sender: true, type: true, header: true });
    expect(named.kinds.Persistent).toEqual(core.DEFAULT_RULES.kinds.Persistent);
    expect(off.kinds.Basic.show.header).toBe(false);
    expect(JSON.stringify(core.DEFAULT_RULES)).toBe(before);
    expect(core.isRules(named)).toBe(true);
  });

  it('give a person a rule of their own and take it away', () => {
    const muted: WakeRules = withSender(core.DEFAULT_RULES, 'alice', { mode: 'mute', show: null }, core.MAX_SENDERS);
    expect(core.isRules(muted)).toBe(true);
    expect(muted.senders).toEqual({ alice: { mode: 'mute', show: null } });
    expect(withSender(muted, 'alice', null, core.MAX_SENDERS).senders).toEqual({});
    expect(core.DEFAULT_RULES.senders).toEqual({});
  });

  it('refuse a person past the most the worker reads, but still change one already named', () => {
    let full: WakeRules = core.DEFAULT_RULES;
    for (let i: number = 0; i < core.MAX_SENDERS; i += 1) full = withSender(full, `p${i}`, { mode: 'mute', show: null }, core.MAX_SENDERS);
    expect(core.isRules(full)).toBe(true);
    expect(() => withSender(full, 'one-more', { mode: 'mute', show: null }, core.MAX_SENDERS)).toThrow(`At most ${core.MAX_SENDERS} people`);
    expect(withSender(full, 'p0', { mode: 'allow', show: null }, core.MAX_SENDERS).senders.p0.mode).toBe('allow');
  });
});
