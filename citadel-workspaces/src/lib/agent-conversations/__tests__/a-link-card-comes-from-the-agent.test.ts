/**
 * Asking the agent for a link's card, and sending one, over the real request path. The socket is
 * the one stand-in: it records each request and answers as the agent does, on the app's emitter.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { agentLinkPreviews } from '../link-previews';
import { registerConversationSender } from '../sender';
import { greetAs } from './agent-greeting';
import { eventEmitter } from '@/lib/event-emitter';
import { DEFAULT_PRIVACY_SETTINGS, savePrivacySettings } from '@/lib/privacy-settings';
import { ADDRESS, wire } from '@/lib/chat/link-card/__tests__/doubles';
import type { LinkCard } from '@/lib/chat/link-card/link-card';

const ME: bigint = 11n;
const asked: Array<Record<string, unknown>> = [];

/** The agent answers every request with `variant`, naming the request it answers. */
function agent(variant: string, body: Record<string, unknown>): void {
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    asked.push(request);
    const { request_id }: { request_id: string } = request.FetchLinkPreview as { request_id: string };
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', { [variant]: { cid: ME, request_id, ...body } }); });
  });
}
const card = (): Promise<LinkCard | null> => agentLinkPreviews(ME).preview(ADDRESS);

beforeEach(async () => {
  asked.length = 0;
  savePrivacySettings(DEFAULT_PRIVACY_SETTINGS);
  await greetAs({ link_previews: true });
});

describe('a link\'s card', () => {
  it('is what the agent read from the page', async () => {
    agent('LinkPreviewResponse', { preview: wire() });
    await expect(card()).resolves.toMatchObject({ url: ADDRESS, title: 'A page' });
    expect(asked).toEqual([{ FetchLinkPreview: { request_id: expect.any(String), cid: ME, url: ADDRESS } }]);
  });

  it.each([
    ['refuses', 'LinkPreviewFailure', { refusal: 'NoPreview' }],
    ['answers with nothing to show', 'LinkPreviewResponse', { preview: { url: ADDRESS } }],
    ['answers for another page', 'LinkPreviewResponse', { preview: wire({ url: 'https://example.com/b' }) }],
  ])('is none, and no error, when the agent %s', async (_what: string, variant: string, body: Record<string, unknown>) => {
    agent(variant, body);
    await expect(card()).resolves.toBeNull();
    expect(asked).toHaveLength(1);
  });

  it('is never asked of an agent that does not make them', async () => {
    agent('LinkPreviewResponse', { preview: wire() });
    await greetAs({});
    await expect(card()).resolves.toBeNull();
    expect(asked).toEqual([]);
  });

  it('is never asked for with link previews turned off', async () => {
    agent('LinkPreviewResponse', { preview: wire() });
    savePrivacySettings({ ...DEFAULT_PRIVACY_SETTINGS, previewLinks: false });
    await expect(card()).resolves.toBeNull();
    expect(asked).toEqual([]);
  });

  it('is none when the socket is gone', async () => {
    registerConversationSender(() => Promise.reject(new Error('closed')));
    await expect(card()).resolves.toBeNull();
  });

  it('keeps the address out of the console', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'debug', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]): void => { logged.push(a.map(String).join(' ')); });
    agent('LinkPreviewFailure', { refusal: 'Busy' });
    await card();
    vi.restoreAllMocks();
    expect(logged.join('\n')).not.toContain('example.com');
  });
});
