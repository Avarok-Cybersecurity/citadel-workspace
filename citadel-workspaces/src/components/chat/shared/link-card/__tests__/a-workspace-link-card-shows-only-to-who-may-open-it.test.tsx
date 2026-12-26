/**
 * In a message, a link into the workspace shows a card to a reader who may open its target, and
 * nothing at all to anyone else: no card, no name, no sign that the target exists. Driven through
 * the real bubble, card hook and model; replaced are the session (which server, which CID) and the
 * one request to the workspace server (secure-links-api.ts), the I/O boundary.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { LinkPointer } from 'citadel-workspace-client-ts';
import type { PreviewOutcome } from '@/lib/workspace-service/secure-links-operations';

const server: { answer: PreviewOutcome; asked: LinkPointer[] } = { answer: { kind: 'unavailable' }, asked: [] };
vi.mock('@/lib/share/secure-links-api', () => ({
  secureLinksApi: {
    ready: (): boolean => true,
    preview: async (link: LinkPointer): Promise<PreviewOutcome> => { server.asked.push(link); return server.answer; },
  },
}));
vi.mock('@/lib/share/resolve-here', () => ({ thisTabsServer: async (): Promise<string> => 'team.work.example.com' }));
let session: bigint = 1n;
vi.mock('@/lib/workspace-service', () => ({ default: { get currentCid(): bigint { return session; } } }));

const { WorkspaceLinkCard } = await import('../WorkspaceLinkCard');

const LINK: string = `${window.location.origin}/?redirect=${'E'.repeat(43)}&server=team.work.example.com`;

function show(): void {
  render(<MemoryRouter><p>{LINK}</p><WorkspaceLinkCard href={LINK} /></MemoryRouter>);
}

beforeEach((): void => { session += 1n; server.asked = []; });
afterEach(cleanup);

describe('a workspace link in a message', () => {
  it('shows a reader who may open it what it is, and where', async () => {
    server.answer = { kind: 'previewed', target: '/workspace?section=files&peer_id=server&path=%2Fplans&item=q3.pdf', node: null };
    show();
    expect(await screen.findByTestId('workspace-link-card')).toBeTruthy();
    expect(screen.getByTestId('workspace-link-card-title').textContent).toBe('q3.pdf');
    expect(screen.getByTestId('workspace-link-card-place').textContent).toBe('File · /plans');
    expect(server.asked).toEqual([{ Token: { token: 'E'.repeat(43) } }]);
  });

  it('shows a reader who may not open it a plain link and nothing else', async () => {
    server.answer = { kind: 'unavailable' };
    show();
    await waitFor((): void => { expect(server.asked).toHaveLength(1); });
    expect(screen.queryByTestId('workspace-link-card')).toBeNull();
    expect(document.body.textContent).toBe(LINK);
  });

  it('control: the same link, asked by a reader who may, does get its card', async () => {
    server.answer = { kind: 'previewed', target: '/workspace?section=files&peer_id=server&path=%2Fplans', node: null };
    show();
    expect((await screen.findByTestId('workspace-link-card-title')).textContent).toBe('plans');
  });
});
