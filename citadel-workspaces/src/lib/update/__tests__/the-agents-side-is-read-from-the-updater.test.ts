/**
 * The agent's side of the update surface (agent-side-from.ts), read from the updater's stores:
 * the offer is the banner model's, a restart is only `restarting`, and a mismatch keeps the moment
 * it began so its grace is not restarted by every later reading. Pure: no mocks.
 */
import { describe, expect, it } from 'vitest';
import { agentSideFrom, type AgentSideFacts } from '../agent-side-from';
import { NO_AGENT_SIDE, type AgentSide } from '../update-surface';
import type { AgentBanner } from '@/lib/agent-update/banner-model';

const BANNER: AgentBanner = { latest: '0.15.33', current: '0.15.32', restart: true, downloadUrl: 'https://example.test/dmg', stale: false };
const facts = (over: Partial<AgentSideFacts>): AgentSideFacts => ({
  banner: null, phase: { kind: 'idle' }, types: null, version: '0.15.32', released: '0.15.33', onAgentPage: false, before: NO_AGENT_SIDE, now: 5_000, ...over,
});

describe('the agent\'s side', () => {
  it('offers what the banner model names, self-installed only when the agent has it ready', () => {
    expect(agentSideFrom(facts({ banner: BANNER })).offer).toEqual({ version: '0.15.33', from: '0.15.32', install: 'self', downloadUrl: BANNER.downloadUrl });
    expect(agentSideFrom(facts({ banner: { ...BANNER, restart: false } })).offer?.install).toBe('download');
    expect(agentSideFrom(facts({})).offer).toBeNull();
  });

  it('is restarting only while the restart is under way, not once it has ended either way', () => {
    expect(agentSideFrom(facts({ phase: { kind: 'restarting', target: '0.15.33', from: '0.15.32', deadlineAt: 1 } })).restarting).toBe(true);
    expect(agentSideFrom(facts({ phase: { kind: 'updated', version: '0.15.33' } })).restarting).toBe(false);
    expect(agentSideFrom(facts({ phase: { kind: 'failed', target: '0.15.33', message: 'no' } })).restarting).toBe(false);
  });

  it('dates a mismatch from when it began, and forgets the date when it ends', () => {
    const began: AgentSide = agentSideFrom(facts({ types: { kind: 'out-of-step', text: 'x' }, now: 5_000 }));
    expect(began).toMatchObject({ compat: 'out-of-step', mismatchSince: 5_000 });
    const later: AgentSide = agentSideFrom(facts({ types: { kind: 'out-of-step', text: 'x' }, now: 9_000, before: began }));
    expect(later.mismatchSince).toBe(5_000);
    const ended: AgentSide = agentSideFrom(facts({ types: { kind: 'in-step' }, now: 10_000, before: later }));
    expect(ended).toMatchObject({ compat: 'in-step', mismatchSince: null });
    expect(agentSideFrom(facts({ types: { kind: 'agent-too-old', text: 'x' }, now: 11_000, before: ended })).mismatchSince).toBe(11_000);
  });

  it('does not know before either side has said', () => {
    expect(agentSideFrom(facts({ types: null }))).toMatchObject({ compat: 'unknown', mismatchSince: null });
  });
});
