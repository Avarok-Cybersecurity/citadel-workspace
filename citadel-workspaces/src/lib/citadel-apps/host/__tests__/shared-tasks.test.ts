// @vitest-environment node
/**
 * The SDK's `fs` and `lattice` example (apps/sdk-fixtures/shared-tasks) as two members run it:
 * the committed module in the production worker, under the page's own limits (call rate, topic
 * rate and size), with only the stores and the topic's other end standing in.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TopicEvent } from '../../sdk/generated/TopicEvent';
import { FIXTURES } from '../../sdk/__tests__/sdk-paths';
import type { Capability } from '../capabilities';
import { inspectArtifact, type LoadVerdict } from '../inspect';
import { launchAppInstance, type AppInstance, type Launch } from '../instance';
import { InstanceSlots } from '../instance-slots';
import { instanceMemoryFor, STANDARD_HOST_POLICY } from '../limits';
import type { HostPorts, PortAnswer, StoragePort, TopicArrival, TopicPort } from '../ports';
import { FIXTURE_CLOSE_GRACE_MS, fixtureContext } from './app-fixtures';
import { realClock, until } from './in-process';
import { bundleWorkerEntry, threadChannel, type BundledEntry } from './real-worker';

const GRANTED: readonly Capability[] = ['group.topic.publish', 'group.topic.subscribe', 'log', 'storage.local'];
const TOPICS = { max_msg_bytes: 16_384, max_msgs_per_s: 4 } as const;
const PAGE_URL: string = 'https://work.avarok.net/workspace';
const FRAME_MS: number = 16;

/** The topic between the members: what one publishes, the others hear. */
class Topic {
  private readonly heard: Map<string, (event: TopicArrival) => void> = new Map<string, (event: TopicArrival) => void>();

  portOf(username: string): TopicPort {
    return {
      TopicOpen: ({ name }) => ({ ok: { name, members: [] } }),
      TopicPublish: ({ name, body }): PortAnswer<null> => {
        const event: TopicEvent = { message: { from: { username, cid: 1n, app_id: 'net.avarok.fixture', install_id: 'install-1', via: 'group' }, body } };
        for (const [who, hear] of this.heard) if (who !== username) hear({ name, event });
        return { ok: null };
      },
      TopicClose: () => ({ ok: null }),
      onEvent: (listener: (event: TopicArrival) => void) => {
        this.heard.set(username, listener);
        return (): void => { this.heard.delete(username); };
      },
    };
  }
}

function localStore(kv: Map<string, Uint8Array>): StoragePort {
  const no: PortAnswer<never> = { refused: { unavailable: 'not in this test' } };
  return {
    KvGet: ({ key }) => ({ ok: { value: kv.get(key) ?? null } }),
    KvSet: ({ key, value }): PortAnswer<null> => { kv.set(key, value.slice()); return { ok: null }; },
    KvDelete: ({ key }): PortAnswer<null> => { kv.delete(key); return { ok: null }; },
    KvList: ({ prefix, cursor }): ReturnType<StoragePort['KvList']> => {
      const keys: string[] = [...kv.keys()].filter((k: string) => k.startsWith(prefix) && (cursor === null || k > cursor)).sort();
      return { ok: { keys: keys.slice(0, 100), next: keys.length > 100 ? keys[99] : null } };
    },
    KvSetMany: () => no, KvListAuthored: () => no,
  };
}

let entry: BundledEntry | null = null;
beforeAll(async () => { if (FIXTURES.present) entry = await bundleWorkerEntry(); }, 60_000);
afterAll(() => entry?.dispose());

class Member {
  private readonly frames: ReturnType<typeof setInterval>;

  private constructor(readonly instance: AppInstance, readonly log: string[]) {
    this.frames = setInterval(() => instance.frame(FRAME_MS), FRAME_MS);
  }

  static async open(username: string, topic: Topic): Promise<Member> {
    const wasm: Uint8Array = new Uint8Array(readFileSync(join(FIXTURES.path, 'wasm', 'shared-tasks.wasm')));
    const granted: ReadonlySet<Capability> = new Set<Capability>(GRANTED);
    const policy: typeof STANDARD_HOST_POLICY = STANDARD_HOST_POLICY;
    const v: LoadVerdict = await inspectArtifact(wasm, granted, policy.memoryMaxPages);
    if (!v.ok) throw new Error(`refused: ${v.reasons.join(', ')}`);
    const log: string[] = [];
    const topics: TopicPort = topic.portOf(username);
    const ports: HostPorts = {
      storage: localStore(new Map<string, Uint8Array>()), topic: topics,
      log: { LogWrite: ({ message }): PortAnswer<null> => { log.push(message); return { ok: null }; } },
      events: { Subscribe: () => ({ ok: null }), RequestFrames: () => ({ ok: null }) },
      navigate: { currentUrl: () => PAGE_URL, open: () => ({ ok: null }) },
    };
    const launched: Launch = launchAppInstance({
      appId: 'net.avarok.fixture', module: v.module, granted, context: { ...fixtureContext(GRANTED, FIXTURE_CLOSE_GRACE_MS), acting_username: username },
      closeGraceMs: FIXTURE_CLOSE_GRACE_MS, pageUrl: PAGE_URL, memory: instanceMemoryFor(v.memory, policy.memoryMaxPages, policy), policy,
      limits: { topics: TOPICS, p2p: null }, ports, clock: realClock, slots: new InstanceSlots(1), spawn: () => threadChannel(entry as BundledEntry),
    });
    if (!launched.ok) throw new Error('no slot');
    // As the page's mount does.
    topics.onEvent(({ name, event }) => launched.instance.postEvent({ topic: { name, event } }));
    await until(() => launched.instance.state === 'running', 10_000);
    launched.instance.start();
    const member: Member = new Member(launched.instance, log);
    await until(() => log.includes('open=ok'), 10_000);
    return member;
  }

  async ask(command: string): Promise<string> {
    const said: string = `${command.split(' ')[0]}=`;
    const from: number = this.log.length;
    this.instance.postEvent({ ui_action: { id: command } });
    const answer = (): string | undefined => this.log.slice(from).find((l: string) => l.startsWith(said));
    await until(() => answer() !== undefined, 10_000);
    return (answer() as string).slice(said.length);
  }

  end(): void {
    clearInterval(this.frames);
    this.instance.terminate();
  }
}

const task = (title: string, blocks: readonly string[], like: readonly number[]): string => JSON.stringify({ title, blocks, like });

describe(`the shared folder and database example (source: ${FIXTURES.label})`, () => {
  it.skipIf(!FIXTURES.present)('two members share a folder and each ask a database of their own, at the page\'s rates', async () => {
    const topic: Topic = new Topic();
    const ann: Member = await Member.open('ann', topic);
    const bob: Member = await Member.open('bob', topic);
    try {
      expect(await ann.ask(`add shed ${task('Paint the shed', [], [0, 0, 1])}`)).toBe('shed');
      expect(await ann.ask(`add test ${task('Test the parser', ['shed'], [0.9, 0.1, 0])}`)).toBe('test');
      expect(await ann.ask(`add parser ${task('Write the parser', ['test'], [1, 0, 0])}`)).toBe('parser');
      await until(() => bob.log.filter((l: string) => l.startsWith('indexed=')).length === 3, 20_000).catch((e: unknown) => { throw new Error(`${String(e)}: bob ${bob.log.join(' | ')}; ann ${ann.log.join(' | ')}`); });
      for (const member of [ann, bob]) {
        expect(await member.ask('ls')).toBe('parser.json,shed.json,test.json');
        expect(await member.ask('chain parser')).toBe('Test the parser,Paint the shed');
        expect(await member.ask('word parser')).toContain('Write the parser');
      }
      expect(await ann.ask('private for me')).toBe('ann: for me');
      expect(await bob.ask('escape ../notes/mine.txt')).toMatch(/^failed: /);
      expect([ann.instance.state, bob.instance.state]).toEqual(['running', 'running']);
    } finally {
      ann.end();
      bob.end();
    }
  }, 60_000);
});
