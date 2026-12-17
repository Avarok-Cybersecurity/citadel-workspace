/**
 * "Nobody signed in" for the silent update (silent-update.ts) is settled across the browser: this
 * tab, every other tab's registration, and the agent's own session list (orphans included); this
 * browser's remembered sessions decide only when the agent did not answer. And a field holding
 * typed text is what keeps the page from reloading (silent-update-page.ts formHasEdits).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionInformation } from 'citadel-workspace-client-ts';
import { nobodySignedIn, type SessionReading } from '../silent-update';
import { formHasEdits } from '../silent-update-page';

const session: SessionInformation = { cid: 7n } as unknown as SessionInformation;
const none: SessionReading = { thisTab: null, otherTabs: [null, null], agent: { ok: true, sessions: [], signedOut: [] }, remembered: 0 };

describe('nobody signed in', () => {
  it('when no tab holds a session and the agent holds none', () => {
    expect(nobodySignedIn(none)).toBe(true);
  });

  it.each<[string, SessionReading]>([
    ['this tab holds one', { ...none, thisTab: 7n }],
    ['another tab holds one', { ...none, otherTabs: [null, 9n] }],
    ['the agent holds one no tab claims (an orphan)', { ...none, agent: { ok: true, sessions: [session], signedOut: [] } }],
    ['the agent did not answer and this browser remembers one', { ...none, agent: null, remembered: 1 }],
    ['the agent refused and this browser remembers one', { ...none, agent: { ok: false, sessions: [], signedOut: [] }, remembered: 1 }],
  ])('is false when %s', (_: string, reading: SessionReading) => {
    expect(nobodySignedIn(reading)).toBe(false);
  });

  it('without the agent, is this browser remembering none', () => {
    expect(nobodySignedIn({ ...none, agent: null, remembered: 0 })).toBe(true);
  });
});

describe('a form being filled in', () => {
  afterEach((): void => { document.body.innerHTML = ''; });

  it('holds typed text in a field', () => {
    document.body.innerHTML = '<form><input name="workspace" /><input type="checkbox" /></form>';
    const field: HTMLInputElement = document.querySelector('input[name="workspace"]') as HTMLInputElement;
    expect(formHasEdits(document)).toBe(false);
    field.value = 'Acme';
    expect(formHasEdits(document)).toBe(true);
    field.value = '';
    expect(formHasEdits(document), 'an emptied field is no longer an edit').toBe(false);
  });

  it('ignores what the page itself put in a field, and boxes that are not text', () => {
    document.body.innerHTML = '<input value="prefilled" /><input type="checkbox" checked /><textarea>kept</textarea>';
    expect(formHasEdits(document)).toBe(false);
    (document.querySelector('textarea') as HTMLTextAreaElement).value = 'kept, and more';
    expect(formHasEdits(document)).toBe(true);
  });
});
