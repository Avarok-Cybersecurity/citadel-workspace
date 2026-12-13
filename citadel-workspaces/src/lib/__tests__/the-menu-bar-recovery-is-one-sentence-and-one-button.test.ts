/**
 * The menu-bar recovery state fits the connection modal: a title, one sentence, one primary
 * action, and the browser takeover only behind the disclosure, with its consequence said.
 */
import { describe, expect, it } from 'vitest';
import { menuBarRecoveryState } from '../agent-problem-state';
import { AGENT_SETUP_COPY } from '../agent-setup-copy';

describe('the menu-bar recovery state', () => {
  const calls: string[] = [];
  const state = menuBarRecoveryState({ tryAgain: (): void => { calls.push('try'); }, useBrowser: (): void => { calls.push('browser'); } });

  it('is one sentence under the title', () => {
    expect(state.title).toBe(AGENT_SETUP_COPY.recoverAgent.title);
    expect(state.sentence.split(/[.!?](\s|$)/).filter((s) => s.trim().length > 1)).toHaveLength(1);
  });

  it('has trying again as its one primary action and the browser takeover collapsed', () => {
    state.primary.run();
    expect(state.primary.label).toBe(AGENT_SETUP_COPY.recoverAgent.tryAgain);
    expect(state.collapsed.map((a) => a.label)).toEqual([AGENT_SETUP_COPY.recoverAgent.useBrowser]);
    expect(state.collapsed[0]?.consequence).toBe(AGENT_SETUP_COPY.recoverAgent.useBrowserWhy);
    state.collapsed[0]?.run();
    expect(calls).toEqual(['try', 'browser']);
  });
});
