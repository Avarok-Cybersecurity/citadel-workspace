/**
 * A live document shared in a direct chat is listed in the view both peers have in common, on
 * both sides: the sharer's transcript holds the message as sent, the other's as received. It is
 * listed however far back the message is (every stored page is read), once, and only between the
 * two peers whose chat it was shared in: with three people, each pair sees its own documents.
 *
 * The messenger is replaced by its stored pages (IndexedDB behind the agent is I/O); the real
 * transcript reader, document rule and rows run.
 */
import { describe, expect, it } from 'vitest';
import type { ConversationMetadata, MessagePage, P2PConversation, P2PMessage } from '@/lib/p2p/p2p-types';
import { messengerTranscripts, type TranscriptSource } from '../messenger-transcripts';
import { sharedDocuments } from '../shared-documents';
import type { NamedItem } from '../recent-items';

const ALICE: bigint = 10n;
const BOB: bigint = 20n;
const CAROL: bigint = 30n;
const PER_PAGE: number = 2;

let index: number = 0;
const message = (from: bigint, to: bigint, at: number, doc: { id: string; title: string } | null): P2PMessage => ({
  id: `m-${index += 1}`, content: doc === null ? 'hello' : `Created live document: ${doc.title}`, sender_cid: from, recipient_cid: to,
  timestamp: at, index, status: 'delivered', message_type: doc === null ? 'text' : 'live_document',
  document_id: doc?.id, document_title: doc?.title,
});

/** Who has which chat: each message is stored by both ends, under the other's CID. */
class World {
  private readonly stored: Map<string, P2PMessage[]> = new Map<string, P2PMessage[]>();
  say(from: bigint, to: bigint, at: number, doc: { id: string; title: string } | null = null): void {
    for (const [owner, peer] of [[from, to], [to, from]] as const) {
      const key: string = `${owner}/${peer}`;
      this.stored.set(key, [...(this.stored.get(key) ?? []), message(from, to, at, doc)]);
    }
  }
  messengerOf(owner: bigint): TranscriptSource {
    const chat = (peer: bigint): P2PMessage[] => this.stored.get(`${owner}/${peer}`) ?? [];
    const pages = (peer: bigint): P2PMessage[][] => {
      const all: P2PMessage[] = chat(peer);
      return Array.from({ length: Math.ceil(all.length / PER_PAGE) }, (_: unknown, i: number): P2PMessage[] => all.slice(i * PER_PAGE, (i + 1) * PER_PAGE));
    };
    return {
      waitForReady: async (): Promise<void> => undefined,
      // The messenger holds the latest page in memory.
      getConversation: (peer: bigint): P2PConversation | undefined => (chat(peer).length === 0 ? undefined : {
        peerCid: peer, messages: pages(peer).at(-1) ?? [], lastMessageIndex: 0, unreadCount: 0, totalMessageCount: chat(peer).length, newestMessageTimestamp: chat(peer).at(-1)?.timestamp ?? 0, typing: false, lastTypingUpdate: 0, presence: null,
      }),
      getConversationMetadata: async (peer: bigint): Promise<ConversationMetadata | null> => (chat(peer).length === 0 ? null : {
        peerCid: peer, ownerCid: owner, totalMessageCount: chat(peer).length, oldestMessageTimestamp: 0, newestMessageTimestamp: 0,
        latestPage: pages(peer).length - 1, messagesPerPage: PER_PAGE, unreadCount: 0, lastMessageIndex: 0, lastUpdated: 0,
      }),
      loadMessagePage: async (peer: bigint, n: number): Promise<MessagePage | null> => {
        const page: P2PMessage[] | undefined = pages(peer)[n];
        return page === undefined ? null : { peerCid: peer, pageNumber: n, messages: page, pageTimestamps: { minTimestamp: 0, maxTimestamp: 0 } };
      },
    };
  }
}

async function listed(world: World, viewer: bigint, peer: bigint): Promise<string[]> {
  const documents: NamedItem[] = sharedDocuments(await messengerTranscripts(world.messengerOf(viewer)).all(peer));
  return documents.map((d: NamedItem): string => d.title);
}

describe('live documents in the view two peers share', () => {
  it('are listed for the sharer and for the peer who never opened them, however far back', async () => {
    const world: World = new World();
    world.say(ALICE, BOB, 1, { id: 'cdoc-plan', title: 'Launch plan' });
    for (let at: number = 2; at < 9; at += 1) world.say(at % 2 === 0 ? BOB : ALICE, at % 2 === 0 ? ALICE : BOB, at);
    world.say(BOB, ALICE, 9, { id: 'cdoc-budget', title: 'Budget' });

    expect(await listed(world, ALICE, BOB)).toEqual(['Budget', 'Launch plan']);
    expect(await listed(world, BOB, ALICE)).toEqual(['Budget', 'Launch plan']);
  });

  it('lists a document shared twice once, under its latest name', async () => {
    const world: World = new World();
    world.say(ALICE, BOB, 1, { id: 'cdoc-plan', title: 'Plan' });
    world.say(BOB, ALICE, 2, { id: 'cdoc-plan', title: 'Plan, final' });
    expect(await listed(world, BOB, ALICE)).toEqual(['Plan, final']);
  });

  it('with three people, each pair sees exactly what was shared between them, from both ends', async () => {
    const world: World = new World();
    world.say(ALICE, BOB, 1, { id: 'cdoc-ab', title: 'Alice and Bob' });
    world.say(ALICE, CAROL, 2, { id: 'cdoc-ac', title: 'Alice and Carol' });
    world.say(CAROL, BOB, 3, { id: 'cdoc-bc', title: 'Bob and Carol' });
    const pairs: [bigint, bigint, string][] = [[ALICE, BOB, 'Alice and Bob'], [ALICE, CAROL, 'Alice and Carol'], [BOB, CAROL, 'Bob and Carol']];
    for (const [one, other, title] of pairs) {
      expect(await listed(world, one, other)).toEqual([title]);
      expect(await listed(world, other, one)).toEqual([title]);
    }
  });

  it('is empty for two peers who never chatted', async () => {
    expect(await listed(new World(), ALICE, BOB)).toEqual([]);
  });
});
