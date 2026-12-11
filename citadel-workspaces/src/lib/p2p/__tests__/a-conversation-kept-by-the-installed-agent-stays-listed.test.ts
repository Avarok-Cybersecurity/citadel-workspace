/**
 * Signed in on the in-page agent, a person whose conversations are with the installed agent still
 * finds each of them in the list; the chat itself says where the messages are.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { registerConversationSender } from '@/lib/agent-conversations/requests';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { ConversationManager } from '../conversation-manager';

const ME: bigint = 5n;

function agentAnswers(body: Record<string, unknown>): void {
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const { request_id } = request.ConversationList as { request_id: string };
    queueMicrotask(() => eventEmitter.emit('websocket-message', { ConversationListResponse: { request_id, cid: ME, conversations: [], ...body } }));
  });
}

async function listed(): Promise<bigint[]> {
  const manager: ConversationManager = new ConversationManager({ getCurrentCid: async () => ME, maxMessagesPerConversation: 100, maxQueueSize: 100 });
  await manager.loadFromStorage();
  return manager.getAllConversations().map((c) => c.peerCid);
}

describe('the conversation list on the in-page agent', () => {
  beforeEach(() => { instanceManager.setCid(ME); });

  it('has those the installed agent keeps', async () => {
    agentAnswers({ with_installed_agent: [22n, 33n] });
    expect(await listed()).toEqual([22n, 33n]);
  });

  it('is what an older agent answered, which says nothing of the kind', async () => {
    agentAnswers({});
    expect(await listed()).toEqual([]);
  });
});
