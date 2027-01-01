/**
 * The address step asks whether a hosted workspace is there before anything is filled in for it,
 * and says so beside the address. Anything but a clear "no" goes on.
 * Doubled: the page's fetch only.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { noSuchWorkspace, onControlPlane } from '@/lib/admission/__tests__/control-plane-page';
import { normalizeWorkspaceAddress } from '@/lib/workspace-address';
import { ServerConnect } from '../ServerConnect';

const MISSPELT: string = 'acmee.work.avarok.net';
function open(): { onNext: Mock; view: RenderResult; address: HTMLElement } {
  const onNext: Mock = vi.fn();
  const view: RenderResult = render(<MemoryRouter><ServerConnect onNext={onNext} onCancel={vi.fn()} /></MemoryRouter>);
  return { onNext, view, address: screen.getByLabelText('Workspace address') };
}
function next(address: HTMLElement, value: string): void {
  fireEvent.change(address, { target: { value } });
  fireEvent.click(screen.getByTestId('wizard-next'));
}

afterEach((): void => { vi.unstubAllGlobals(); document.head.replaceChildren(); });

describe('the address step', () => {
  it('stays, and says there is no workspace at the address until it is changed', async () => {
    const asked: string[] = onControlPlane(noSuchWorkspace);
    const { onNext, address } = open();
    next(address, MISSPELT);
    expect((await screen.findByRole('alert')).textContent).toContain(`There is no workspace at ${MISSPELT}.`);
    expect(address).toHaveAccessibleDescription(/There is no workspace/);
    expect(address).toBeInvalid();
    expect(asked).toEqual(['/api/admission/acmee']);
    expect(onNext).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Fix it' }));
    expect(address).toHaveFocus();
    fireEvent.change(address, { target: { value: 'acme.work.avarok.net' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['there is one', (): Response => Response.json({ turnstile: { required: false, siteKey: 'k' } })],
    ['it is suspended', (): Response => Response.json({ error: 'suspended' }, { status: 403 })],
    ['another workspace\'s host was asked, which answers for no other', (): Response => new Response(null, { status: 404 })],
    ['nothing answers', (): Response => { throw new TypeError('Failed to fetch'); }],
  ])('goes on when %s', async (_why: string, answer: () => Response) => {
    onControlPlane(answer);
    const { onNext, address } = open();
    next(address, MISSPELT);
    await waitFor(() => expect(onNext).toHaveBeenCalledOnce());
  });

  it('asks nothing about a server that is not hosted here', () => {
    const asked: string[] = onControlPlane(noSuchWorkspace);
    const { onNext, address } = open();
    next(address, ' citadel.example.com ');
    expect(onNext, 'the address as the agent dials it, not as it was typed').toHaveBeenCalledWith(normalizeWorkspaceAddress('citadel.example.com'), '');
    expect(onNext).toHaveBeenCalledOnce();
    expect(asked).toEqual([]);
  });

  it('leads nowhere once it is closed', async () => {
    let answer: (r: Response) => void = (): void => undefined;
    onControlPlane(() => new Promise<Response>((done) => { answer = done; }));
    const { onNext, view, address } = open();
    next(address, 'acme.work.avarok.net');
    view.unmount();
    await act(async (): Promise<void> => { answer(Response.json({})); await new Promise((r) => setTimeout(r, 0)); });
    expect(onNext).not.toHaveBeenCalled();
  });
});
