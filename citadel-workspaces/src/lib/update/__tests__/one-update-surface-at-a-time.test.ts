/**
 * One owner of update state (update-surface.ts): a newer page, a newer agent, a restart and a
 * mismatch of wire types come out as exactly one surface. The owner's screens of 2026-12-20 had
 * "out of step", "0.15.32 is installed" and "This tab is out of date" stacked; each case below is
 * one of those combinations. Pure: no mocks.
 */
import { describe, expect, it } from 'vitest';
import { NO_AGENT_SIDE, updateSurface, type AgentOffer, type AgentSide, type SurfaceInput, type UpdateSurface } from '../update-surface';
import { UPDATE_IDLE, type UpdateProgress } from '@/lib/pwa/update-progress';

const GRACE: number = 20_000;
const SELF: AgentOffer = { version: '0.15.33', from: '0.15.32', install: 'self', downloadUrl: 'https://example.test/dmg' };
const BY_HAND: AgentOffer = { ...SELF, install: 'download' };
const RUNNING: UpdateProgress = { kind: 'running', step: 'download', bytes: null };

type Over = Omit<Partial<SurfaceInput>, 'agent'> & { agent?: Partial<AgentSide> };

function surface(over: Over): UpdateSurface {
  const { agent, ...rest } = over;
  return updateSurface({ page: null, run: UPDATE_IDLE, dismissed: null, now: 100_000, graceMs: GRACE, ...rest, agent: { ...NO_AGENT_SIDE, ...agent } });
}

describe('the one update surface', () => {
  it('is nothing when nothing is newer', () => {
    expect(surface({ agent: { compat: 'in-step', version: '0.15.32', released: '0.15.32' } })).toEqual({ kind: 'none' });
  });

  it('offers a newer page alone', () => {
    expect(surface({ page: 'waiting' })).toEqual({ kind: 'offer', page: 'waiting', agent: null, required: false, auto: false });
  });

  it('offers a newer page and an agent that is ready as ONE press', () => {
    expect(surface({ page: 'stale', agent: { offer: SELF, compat: 'in-step' } })).toEqual({ kind: 'offer', page: 'stale', agent: SELF, required: false, auto: false });
  });

  it('leaves a hand-installed agent out of the page\'s offer: the press cannot take it', () => {
    expect(surface({ page: 'deployed', agent: { offer: BY_HAND } })).toMatchObject({ kind: 'offer', agent: null });
  });

  it('offers an agent that is ready alone, and a hand-installed one as a download', () => {
    expect(surface({ agent: { offer: SELF } })).toEqual({ kind: 'offer', page: null, agent: SELF, required: false, auto: false });
    expect(surface({ agent: { offer: BY_HAND } })).toEqual({ kind: 'agent-download', version: '0.15.33', downloadUrl: BY_HAND.downloadUrl });
  });

  it('says an agent-only offer neither on the /agent page nor once put off, but still says the page\'s', () => {
    expect(surface({ agent: { offer: SELF, onAgentPage: true } })).toEqual({ kind: 'none' });
    expect(surface({ agent: { offer: SELF }, dismissed: '0.15.33' })).toEqual({ kind: 'none' });
    expect(surface({ agent: { offer: BY_HAND }, dismissed: '0.15.33' })).toEqual({ kind: 'none' });
    expect(surface({ page: 'waiting', agent: { offer: SELF, onAgentPage: true }, dismissed: '0.15.33' })).toMatchObject({ kind: 'offer', page: 'waiting' });
  });

  it('shows only the press while one is under way, failed or just finished', () => {
    const everything: Over = { page: 'stale', agent: { offer: SELF, compat: 'out-of-step', mismatchSince: 0 } };
    expect(surface({ ...everything, run: RUNNING })).toEqual({ kind: 'running' });
    expect(surface({ ...everything, run: { ...RUNNING, kind: 'failed' } })).toEqual({ kind: 'running' });
    expect(surface({ ...everything, run: { kind: 'done', agent: '0.15.33' } })).toEqual({ kind: 'running' });
  });

  it('draws nothing for the silent update\'s attempt, which nobody pressed and nobody is shown', () => {
    expect(surface({ run: { ...RUNNING, unseen: true } })).toEqual({ kind: 'none' });
    // NEGATIVE CONTROL: the same attempt, pressed, is the banner's progress.
    expect(surface({ run: RUNNING })).toEqual({ kind: 'running' });
  });
});

describe('a mismatch of wire types', () => {
  const old: Partial<AgentSide> = { compat: 'out-of-step', version: '0.15.32', released: '0.15.32' };

  it('with a newer page there, is that page\'s offer, taken unasked: never a banner of its own', () => {
    expect(surface({ page: 'stale', agent: { ...old, mismatchSince: 0 } })).toEqual({ kind: 'offer', page: 'stale', agent: null, required: true, auto: true });
  });

  it('is not said while the agent is being replaced', () => {
    expect(surface({ agent: { ...old, mismatchSince: 0, restarting: true } })).toEqual({ kind: 'none' });
  });

  it('is not said within the grace after it is first seen', () => {
    expect(surface({ agent: { ...old, mismatchSince: 100_000 - GRACE + 1 } })).toEqual({ kind: 'none' });
    expect(surface({ agent: { ...old, mismatchSince: null } })).toEqual({ kind: 'none' });
  });

  it('is said once it has lasted the grace with no newer page', () => {
    expect(surface({ agent: { ...old, mismatchSince: 100_000 - GRACE } })).toEqual({ kind: 'incompatible', facts: { compat: 'out-of-step', version: '0.15.32', released: '0.15.32', offer: null } });
  });

  it('with an older agent that can update itself, is that agent\'s offer at once', () => {
    expect(surface({ agent: { ...old, offer: SELF, mismatchSince: 100_000 } })).toEqual({ kind: 'offer', page: null, agent: SELF, required: true, auto: false });
  });

  it('is said the same way for an agent too old to name its types', () => {
    expect(surface({ agent: { compat: 'agent-too-old', mismatchSince: 0, offer: BY_HAND } })).toMatchObject({ kind: 'incompatible', facts: { compat: 'agent-too-old', offer: BY_HAND } });
  });
});
