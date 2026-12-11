/**
 * The setup list never nags an established workspace: it is for one that has no space yet, or
 * nobody in it but the person reading. A workspace in use that never rewrote its home page is not
 * asked to. And a person who hides the list has hidden it for good, for their account alone.
 *
 * Real: the rules and the choice. Double: the browser's store, as a map behind the choice's port.
 */
import { describe, expect, it } from 'vitest';
import { setupSteps, type SetupFacts, type SetupStep } from '../setup-steps';
import { setupListChoiceOver, type SetupListChoice } from '../setup-hidden';

const facts = (more: Partial<SetupFacts>): SetupFacts => ({
  workspaceName: 'Tidewater Labs', spaces: 0, members: 1, rosterKnown: true, homeWritten: false, levelName: 'space',
  can: { createSpace: true, invite: true, writeHome: true }, ...more,
});
const ids = (steps: SetupStep[]): string[] => steps.map((step: SetupStep): string => `${step.id}:${step.done}`);

describe('who the setup list is for', () => {
  it('is not drawn for a workspace with spaces and people, whatever its home page says', () => {
    expect(setupSteps(facts({ spaces: 3, members: 12, homeWritten: false }))).toEqual([]);
    expect(setupSteps(facts({ spaces: 1, members: 2, homeWritten: false }))).toEqual([]);
  });

  it('is drawn while there is no space yet, and while there is nobody else', () => {
    expect(ids(setupSteps(facts({ spaces: 0, members: 12 })))).toEqual(['name:true', 'space:false', 'invite:true', 'home:false']);
    expect(ids(setupSteps(facts({ spaces: 3, members: 1 })))).toEqual(['name:true', 'space:true', 'invite:false', 'home:false']);
  });

  it('does not take an unread roster for a workspace of one', () => {
    expect(setupSteps(facts({ spaces: 3, members: 0, rosterKnown: false }))).toEqual([]);
    expect(ids(setupSteps(facts({ spaces: 0, members: 0, rosterKnown: false, can: { createSpace: true, invite: false, writeHome: true } })))).toEqual(['name:true', 'space:false', 'home:false']);
  });
});

describe('hiding the setup list', () => {
  const choice = (kept: Map<string, unknown>): SetupListChoice => setupListChoiceOver({
    read: async (key: string): Promise<unknown> => kept.get(key),
    write: async (key: string): Promise<void> => { kept.set(key, true); },
  });
  const mara: { tenant: string; cid: bigint; } = { tenant: 'tidewater.example:12349', cid: 7n };

  it('is kept, for that account on that server and nobody else', async () => {
    const kept: Map<string, unknown> = new Map();
    expect(await choice(kept).isHidden(mara)).toBe(false);
    await choice(kept).hide(mara);
    // A second choice over the same store is the next visit.
    expect(await choice(kept).isHidden(mara)).toBe(true);
    expect(await choice(kept).isHidden({ ...mara, cid: 8n })).toBe(false);
    expect(await choice(kept).isHidden({ ...mara, tenant: 'other.example:12349' })).toBe(false);
  });

  it('refuses a record it did not write rather than reading it as a choice', async () => {
    const kept: Map<string, unknown> = new Map();
    await choice(kept).hide(mara);
    kept.set([...kept.keys()][0], 'yes');
    await expect(choice(kept).isHidden(mara)).rejects.toThrow(/setup list/);
  });
});
