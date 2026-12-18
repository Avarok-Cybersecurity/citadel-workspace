/**
 * A link into the workspace gets a card made for its READER, asked with the reader's session,
 * and only when their server says they may view what it opens. The sender's view is never sent:
 * a message carrying a workspace link carries no card, so a reader without access learns nothing.
 */
import { describe, expect, it } from 'vitest';
import type { LinkPointer } from 'citadel-workspace-client-ts';
import { addressToPreview } from '@/lib/chat/link-card/link-card';
import type { PreviewOutcome } from '@/lib/workspace-service/secure-links-operations';
import { cardForLink, cardOf, workspaceLinkIn, workspaceLinkOf, type CardIO, type WorkspaceLink } from '../workspace-link-card';

const ORIGIN: string = window.location.origin;
const TOKEN: string = 'D'.repeat(43);
const SERVER: string = 'team.work.example.com';
const SECURE: string = `${ORIGIN}/?redirect=${TOKEN}&server=${SERVER}`;
const ROOM: string = '/workspace?nodeId=room-1';

function io(answer: PreviewOutcome | Error, server: string | null = SERVER): CardIO & { asked: LinkPointer[] } {
  const asked: LinkPointer[] = [];
  return {
    asked,
    ready: (): boolean => true,
    sessionServer: async (): Promise<string | null> => server,
    preview: async (link: LinkPointer): Promise<PreviewOutcome> => { asked.push(link); if (answer instanceof Error) throw answer; return answer; },
  };
}

describe('which links point into the workspace', () => {
  it('reads a secure link and an in-app path on this origin', () => {
    expect(workspaceLinkOf(SECURE, ORIGIN)).toEqual({ pointer: { Token: { token: TOKEN } }, server: SERVER });
    expect(workspaceLinkOf(`${ORIGIN}${ROOM}`, ORIGIN)).toEqual({ pointer: { Target: { target: ROOM } }, server: null });
  });

  it.each([
    ['another site', `https://evil.example/?redirect=${TOKEN}&server=${SERVER}`],
    ['another site with an app path', 'https://evil.example/workspace?nodeId=x'],
    ['a route a link may not open', `${ORIGIN}/settings`],
    ['a malformed token', `${ORIGIN}/?redirect=short&server=${SERVER}`],
    ['a script', 'javascript:alert(1)'],
  ])('control: %s is not one', (_what: string, href: string) => {
    expect(workspaceLinkOf(href, ORIGIN)).toBeNull();
  });

  it('finds the first one in a message', () => {
    expect(workspaceLinkIn(`see https://example.org and ${SECURE} too`, ORIGIN)).toBe(SECURE);
    expect(workspaceLinkIn('nothing here but https://example.org', ORIGIN)).toBeNull();
  });

  it('carries no card in the message itself: a workspace link is never previewed by the sender', () => {
    expect(addressToPreview(`look: ${SECURE}`)).toBeNull();
    expect(addressToPreview(`look: ${ORIGIN}${ROOM}`)).toBeNull();
  });
});

describe('the card a reader gets', () => {
  const ADMITTED: PreviewOutcome = { kind: 'previewed', target: ROOM, node: { name: 'Plans', level: 'Room', path: ['Ops'] } };
  const LINK: WorkspaceLink = { pointer: { Token: { token: TOKEN } }, server: SERVER };

  it('names what a permitted reader may open, its kind and where it is', async () => {
    expect(await cardForLink(io(ADMITTED), LINK)).toEqual({ kind: 'node', title: 'Plans', label: 'Room', place: 'Ops' });
  });

  it('is nothing for a reader the server refuses, or an expired or revoked link', async () => {
    expect(await cardForLink(io({ kind: 'unavailable' }), LINK)).toBeNull();
  });

  it('is nothing when the request fails', async () => {
    expect(await cardForLink(io(new Error('timed out')), LINK)).toBeNull();
  });

  it("never sends a secure link's token to a server other than the one it names", async () => {
    const elsewhere: CardIO & { asked: LinkPointer[] } = io(ADMITTED, 'other.example.com');
    expect(await cardForLink(elsewhere, LINK)).toBeNull();
    expect(elsewhere.asked).toEqual([]);
  });

  it('refuses an answer that would open somewhere outside the app', async () => {
    expect(await cardForLink(io({ kind: 'previewed', target: '//evil.example', node: null }), LINK)).toBeNull();
  });

  it.each([
    ['/workspace?section=files&peer_id=server&path=%2Fplans&item=q3.pdf', { kind: 'file', title: 'q3.pdf', label: 'File', place: '/plans' }],
    ['/workspace?section=files&peer_id=server&path=%2Fplans%2F2027', { kind: 'folder', title: '2027', label: 'Folder', place: '/plans' }],
    ['/workspace?section=files&peer_id=server&path=%2Fplans', { kind: 'folder', title: 'plans', label: 'Folder', place: '/' }],
  ] as const)('reads %s', (target: string, card: object) => {
    expect(cardOf({ kind: 'previewed', target, node: null })).toEqual(card);
  });
});
