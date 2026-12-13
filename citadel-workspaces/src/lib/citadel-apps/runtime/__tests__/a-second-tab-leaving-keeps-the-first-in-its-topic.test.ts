/**
 * Two tabs of one session run one app's topic (the compute pool's step 4 in UI run 49088609979:
 * B's second window opened the space, then went to Settings). Group membership is the session's,
 * at the agent, so the second tab leaving must not take the first out: the leader forwards a
 * tab's GroupLeave only when no other tab holds the group (multi-instance/group-holds.ts).
 *
 * Production: each tab's topic port, plane registry, holding seat and hold announcer, and the
 * leader's gate. Faked: the agent (the one I/O boundary; it keeps the session's membership, and
 * a session out of a group has its sends fail and hears nothing, as the real agent does) and the
 * BroadcastChannel hop to the leader, which is a function call naming the sending tab.
 */
import { describe, expect, it } from 'vitest';
import type { TopicArrival } from '../../host/ports';
import type { AgentLink } from '../agent-link';
import { InstallPlaneRegistry } from '../install-plane-registry';
import { PeerAuthority } from '../peer-authority';
import { encodeTopicMessage } from '../topic-model';
import { topicPort, type OwnedTopicPort } from '../topic-port';
import { groupHoldAnnouncer, holdingSeat, type GroupHoldAnnouncer } from '../group-hold-announcer';
import type { PeerAuthorization } from '../../member-consent-types';
import { GroupHolds, gateGroupRequest } from '@/lib/multi-instance/group-holds';
import { groupKeyToId, parseGroupKey } from '@/lib/group-conversations/group-key';

const APP: string = 'net.avarok.compute-pool';
const ME: bigint = 100n;
const PEER: bigint = 8n;
const GROUP_ID: string = '5:9';
const KEY: Readonly<{ cid: bigint; mgid: bigint }> = { cid: 5n, mgid: 9n };
type Body = Record<string, unknown>;

interface Tab { link: AgentLink; leaderChanges: (l: () => void) => () => void }
interface Session {
  tab: (name: string) => Tab;
  holds: GroupHolds;
  forwarded: string[];
  deliver: () => Promise<void>;
  settle: () => Promise<void>;
  newLeader: () => Promise<void>;
}
interface Page { port: OwnedTopicPort; heard: TopicArrival[] }

/** The session's agent behind one leader: membership, answers to every tab, and the leader's gate in front. */
function session(): Session {
  const members: Set<string> = new Set<string>();
  const tabs: Set<(m: unknown) => void>[] = [];
  const holds: GroupHolds = new GroupHolds();
  const forwarded: string[] = [];
  let leaderChanged: (() => void)[] = [];
  const toAll = (m: unknown): void => { queueMicrotask(() => tabs.forEach((t) => t.forEach((h) => h(m)))); };
  const agent = (variant: string, body: Body): void => {
    forwarded.push(variant);
    const id: unknown = body.request_id;
    const group: string = body.group_key === undefined ? '' : groupKeyToId(parseGroupKey(body.group_key));
    if (variant === 'GroupListJoined') toAll({ GroupListJoinedSuccess: { cid: ME, groups: [...members].map(() => KEY), request_id: id, pending_invites: [], owners: [] } });
    if (variant === 'GroupRequestJoin') { members.add(group); toAll({ GroupRequestJoinSuccess: { cid: ME, group_key: KEY, request_id: id } }); toAll({ GroupChannelCreateSuccess: { cid: ME, group_key: KEY, request_id: null } }); }
    if (variant === 'GroupLeave') { members.delete(group); toAll({ GroupLeaveSuccess: { cid: ME, group_key: KEY, request_id: id } }); }
    if (variant === 'GroupMessage') toAll(members.has(group) ? { GroupMessageSuccess: { cid: ME, request_id: id } } : { GroupMessageFailure: { cid: ME, message: 'Group Connection not found', request_id: id } });
  };
  const tab = (name: string): Tab => {
    const handlers: Set<(m: unknown) => void> = new Set();
    tabs.push(handlers);
    let n: number = 0;
    return {
      link: {
        newRequestId: () => `${name}-${++n}`,
        listen: (h) => { handlers.add(h); return () => handlers.delete(h); },
        send: async (request: Body): Promise<void> => {
          if (gateGroupRequest(holds, request, name, toAll)) return;
          const [variant, body] = Object.entries(request)[0] as [string, Body];
          agent(variant, body);
        },
      },
      leaderChanges: (l) => { leaderChanged.push(l); return () => { leaderChanged = leaderChanged.filter((x) => x !== l); }; },
    };
  };
  const settle = (): Promise<void> => new Promise<void>((r) => setTimeout(r, 0));
  const deliver = async (): Promise<void> => {
    if (members.has(GROUP_ID)) toAll({ GroupMessageNotification: { cid: ME, peer_cid: PEER, group_key: KEY, message: encodeTopicMessage('pool', new Uint8Array([4])), request_id: null } });
    await settle();
  };
  const newLeader = async (): Promise<void> => { holds.clear(); leaderChanged.forEach((l) => l()); await settle(); };
  return { tab, holds, forwarded, deliver, settle, newLeader };
}

/** One tab's page: its own registry, one instance of the app holding the topic. */
async function page(s: Session, name: string): Promise<Page> {
  const t: Tab = s.tab(name);
  const announcer: GroupHoldAnnouncer = groupHoldAnnouncer(t.link.send, t.leaderChanges);
  const admit = async (peerCid: bigint): Promise<PeerAuthorization> => ({ ok: true, peer: { username: 'alice', cid: peerCid, app_id: APP, install_id: 'inst-a' }, untilMs: 60_000n });
  const port: OwnedTopicPort = topicPort({
    seat: holdingSeat(new InstallPlaneRegistry().attach('inst-1', APP), ME, announcer), cid: ME, agent: t.link, topics: ['pool'],
    limits: { max_msg_bytes: 64, max_msgs_per_s: 2 }, timeoutMs: 1000, authority: new PeerAuthority(admit, () => 0, 30), topicGroup: async () => GROUP_ID,
    record: { group: () => undefined, request: () => undefined }, refused: () => undefined, notAMember: () => undefined,
  });
  const heard: TopicArrival[] = [];
  port.onEvent((a: TopicArrival) => heard.push(a));
  expect(await port.TopicOpen({ name: 'pool' })).toEqual({ ok: { name: 'pool', members: [] } });
  await s.settle();
  return { port, heard };
}

const leaves = (s: Session): number => s.forwarded.filter((v: string) => v === 'GroupLeave').length;

describe('two tabs of one session in one topic', () => {
  it('tab 2 joining then leaving leaves tab 1 sending and receiving', async () => {
    const s: Session = session();
    const one: Page = await page(s, 'tab-1');
    const two: Page = await page(s, 'tab-2');
    await two.port.closeAll();
    expect(leaves(s), 'tab 2 took the session out of the group').toBe(0);
    expect(await one.port.TopicPublish({ name: 'pool', body: new Uint8Array([1]) })).toEqual({ ok: null });
    await s.deliver();
    expect(one.heard).toHaveLength(1);
  });

  it('the last tab leaving does leave the group', async () => {
    const s: Session = session();
    const one: Page = await page(s, 'tab-1');
    const two: Page = await page(s, 'tab-2');
    await two.port.closeAll();
    await one.port.closeAll();
    expect(leaves(s)).toBe(1);
  });

  it('a closed tab\'s hold is released: the other tab leaving then leaves the group', async () => {
    const s: Session = session();
    const one: Page = await page(s, 'tab-1');
    await page(s, 'tab-2');
    s.holds.dropTab('tab-2');
    await one.port.closeAll();
    expect(leaves(s)).toBe(1);
  });

  it('a new leader learns the holds again from the tabs', async () => {
    const s: Session = session();
    const one: Page = await page(s, 'tab-1');
    const two: Page = await page(s, 'tab-2');
    await s.newLeader();
    await two.port.closeAll();
    expect(leaves(s), 'the new leader forwarded a leave tab 1\'s hold should keep').toBe(0);
    expect(await one.port.TopicPublish({ name: 'pool', body: new Uint8Array([1]) })).toEqual({ ok: null });
  });
});
