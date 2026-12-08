/**
 * The Calendar's "The member hosting Calendar's live updates did not let you in" row, which showed
 * for good: when the kernel refused this member the topic (TopicGroup answered `Unavailable`), or
 * gave no readable answer, the page called it a host's refusal, though no host was ever asked,
 * and a refusal waits only on Try again. Now the kernel's refusal is its own reason, said as what it
 * is, and an unanswered TopicGroup is a timeout that tries again by itself.
 *
 * TEST FAKE: the agent is an in-memory AgentLink that answers the port's list of joined groups with
 * none (the port's one I/O boundary), and the kernel's TopicGroup is an injected answer. The topic
 * port, the rejoin rules and the notice's words are production; the timer is vitest's fake clock.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PeerAuthorization } from '../../member-consent-types';
import type { TopicGroupAnswer } from '@/lib/workspace-service/apps-peer-operations';
import { joinWords } from '@/components/office/app-zone/TopicJoinNotice';
import type { AgentLink } from '../agent-link';
import { InstallPlaneRegistry } from '../install-plane-registry';
import { PeerAuthority } from '../peer-authority';
import { topicPort, type OwnedTopicPort } from '../topic-port';
import { rejoining, type RejoiningTopicPort, type TopicJoin } from '../topic-rejoin';

const ME: bigint = 100n;

function opened(kernelSays: TopicGroupAnswer): { shown: TopicJoin[]; open: () => Promise<unknown> } {
  const handlers: Set<(m: unknown) => void> = new Set();
  let n: number = 0;
  const agent: AgentLink = {
    newRequestId: () => `req-${++n}`,
    listen: (h) => { handlers.add(h); return () => handlers.delete(h); },
    send: async (request: Record<string, unknown>) => {
      const [variant, body] = Object.entries(request)[0] as [string, Record<string, unknown>];
      if (variant === 'GroupListJoined') queueMicrotask(() => handlers.forEach((h) => h({ GroupListJoinedSuccess: { cid: ME, request_id: body.request_id, groups: [] } })));
    },
  };
  const admit = async (peerCid: bigint): Promise<PeerAuthorization> => ({ ok: true, peer: { username: 'amy', cid: peerCid, app_id: 'a', install_id: 'i' }, untilMs: 60_000n });
  const authority: PeerAuthority = new PeerAuthority(admit, () => 0, 30);
  const inner: OwnedTopicPort = topicPort({
    seat: new InstallPlaneRegistry().attach('cal', 'net.avarok.calendar'), cid: ME, agent, topics: ['cal'],
    limits: { max_msg_bytes: 64, max_msgs_per_s: 2 }, timeoutMs: 1000, authority,
    topicGroup: async (): Promise<TopicGroupAnswer> => kernelSays,
    record: { group: () => undefined, request: () => undefined }, refused: () => undefined, notAMember: () => undefined,
  });
  const shown: TopicJoin[] = [];
  const port: RejoiningTopicPort = rejoining(inner, {
    intervalMs: 1000, wait: { everyMs: 30_000, forMs: 300_000 }, nowMs: (): number => Date.now(),
    after: (ms: number, fire: () => void): (() => void) => { const t: ReturnType<typeof setTimeout> = setTimeout(fire, ms); return (): void => clearTimeout(t); },
    owner: async () => null, presence: () => null, consentChanges: () => (): void => undefined,
    shown: (_topic: string, join: TopicJoin): void => { shown.push(join); },
  });
  return { shown, open: async (): Promise<unknown> => port.TopicOpen({ name: 'cal' }) };
}

async function waitOf(kernelSays: TopicGroupAnswer): Promise<Extract<TopicJoin, { kind: 'waiting' }>> {
  vi.useFakeTimers();
  const r: { shown: TopicJoin[]; open: () => Promise<unknown> } = opened(kernelSays);
  await r.open();
  await vi.advanceTimersByTimeAsync(5_000);
  const last: TopicJoin | undefined = r.shown.at(-1);
  if (last?.kind !== 'waiting') throw new Error(`the join is not waiting: ${JSON.stringify(last)}`);
  return last;
}

describe('a topic the kernel will not give this member', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('is said as unavailable here, never as a host who did not let them in', async () => {
    const wait: Extract<TopicJoin, { kind: 'waiting' }> = await waitOf('unavailable');
    expect(wait).toEqual({ kind: 'waiting', reason: 'unavailable', owner: null, wake: { kind: 'manual' } });
    const words: string = joinWords(wait, 'Calendar');
    expect(words).not.toMatch(/did not let you in/);
    expect(words).toMatch(/^Calendar's live updates are not available to you here/);
  });

  it('with no answer from the kernel, tries again by itself rather than waiting on Try again', async () => {
    const wait: Extract<TopicJoin, { kind: 'waiting' }> = await waitOf('no-answer');
    expect(wait.reason).toBe('timeout');
    expect(wait.wake.kind).toBe('auto');
  });
});
