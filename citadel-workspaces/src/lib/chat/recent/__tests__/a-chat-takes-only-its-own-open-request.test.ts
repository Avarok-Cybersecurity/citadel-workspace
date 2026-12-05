/**
 * The file manager asks one chat to open one document; that chat takes it, once. Another chat
 * leaves it alone, and a later ask replaces one nobody took.
 */
import { describe, expect, it } from 'vitest';
import { chatOpenRequests, type ChatOpenRequests } from '../chat-open-request';

describe('chat open requests', () => {
  it('are taken by the chat they name, once', () => {
    const requests: ChatOpenRequests = chatOpenRequests();
    requests.ask({ conversationKey: '20', kind: 'document', id: 'cdoc-a', title: 'A' });
    expect(requests.take('node:design')).toBeNull();
    expect(requests.take('20')).toEqual({ conversationKey: '20', kind: 'document', id: 'cdoc-a', title: 'A' });
    expect(requests.take('20')).toBeNull();
  });

  it('a later ask replaces one nobody took, and a chat on screen hears it', () => {
    const requests: ChatOpenRequests = chatOpenRequests();
    const heard: string[] = [];
    const stop: () => void = requests.subscribe((): void => { heard.push(requests.take('20')?.id ?? 'none'); });
    requests.ask({ conversationKey: 'node:design', kind: 'file', id: 't-1', title: 'x.pdf' });
    requests.ask({ conversationKey: '20', kind: 'document', id: 'cdoc-b', title: 'B' });
    stop();
    expect(heard.filter((id: string): boolean => id !== 'none')).toEqual(['cdoc-b']);
  });
});
