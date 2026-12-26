/**
 * What a person who came from a terminal sees: where to type the code, the words to recognise that
 * terminal by, and, on the wrong computer, which one to use. The clipboard is the one stand-in: jsdom
 * has none.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SignInPage } from '@/pages/SignIn';
import type { SignInPorts } from '@/lib/sign-in-with-citadel/ports';
import { BEGUN, LINK, NO_IDENTITY, PROVEN, fakePorts, type Script } from '@/lib/sign-in-with-citadel/__tests__/fake-ports';

const HASH: string = `#${LINK.challenge}.build-box`;
const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => { writeText.mockReset().mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true }); });
afterEach(() => { cleanup(); });

function show(script: Partial<Script>): void {
  const { ports } = fakePorts({
    begin: { ok: true, value: { ...BEGUN, aud: 'sw-mcp', display_name: 'synchronized.work MCP' } },
    prove: { ok: true, value: { ...PROVEN, return: 'https://work.avarok.net/sign-in/code', state: LINK.challenge.slice(0, 22) } },
    ...script,
  });
  render(<MemoryRouter initialEntries={[`/s${HASH}`]}><SignInPage ports={(): SignInPorts => ports} /></MemoryRouter>);
}

describe('the code screen', () => {
  it('names the terminal, shows its words and copies the code', async () => {
    show({});
    expect(await screen.findByTestId('sign-in-consent-machine')).toHaveTextContent('build-box');
    fireEvent.change(screen.getByTestId('sign-in-unlock-password'), { target: { value: 'pw' } });
    await act(async () => { fireEvent.click(screen.getByTestId('sign-in-approve')); });
    expect(await screen.findByTestId('sign-in-code')).toHaveTextContent(PROVEN.code);
    expect(screen.getByTestId('sign-in-code-where')).toHaveTextContent('Type this in the terminal on build-box');
    expect(screen.getByTestId('sign-in-code-words')).toHaveTextContent('argue occur napkin');
    await act(async () => { fireEvent.click(screen.getByTestId('sign-in-code-copy')); });
    expect(writeText).toHaveBeenCalledWith(PROVEN.code);
    expect(screen.getByTestId('sign-in-code-copy')).toHaveTextContent('Copied');
  });
});

describe.each([
  ['no agent', { status: null }],
  ['an agent with no identity', { status: NO_IDENTITY }],
])('a computer with %s', (_what: string, script: Partial<Script>) => {
  it('says which computer to use and offers the whole link again', async () => {
    show(script);
    const other: HTMLElement = await screen.findByTestId('sign-in-other-computer');
    expect(other).toHaveTextContent('the computer where you created it');
    const link: string = `${window.location.origin}/s${HASH}`;
    expect(screen.getByTestId('sign-in-link-field')).toHaveValue(link);
    await act(async () => { fireEvent.click(screen.getByTestId('sign-in-link-copy')); });
    expect(writeText).toHaveBeenCalledWith(link);
  });
});
