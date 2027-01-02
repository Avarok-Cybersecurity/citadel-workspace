/**
 * The App Store's "Desktop themes", over a style port a test owns (a real desk store on a Map):
 * a theme is put on your desktop with one button, a theme file is checked before it is taken,
 * and a file that is not a theme is refused with its reasons. Nothing is mocked: the port and
 * the file's text are the view's own seams.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { deskStore, type StylePort } from '@/lib/desktop/desk-store';
import { BUILT_IN_LOOKS } from '@/lib/desktop/looks/builtin';
import DeskThemes from '../DeskThemes';

function port(): StylePort {
  const records: Map<string, unknown> = new Map<string, unknown>();
  return deskStore({
    records: { keyOf: (a: bigint): string => `k${a.toString()}`, barKeyOf: (a: bigint): string => `k${a.toString()}#start-bar`, keys: (): Promise<string[]> => Promise.resolve([...records.keys()]), get: (k: string): Promise<unknown> => Promise.resolve(records.get(k)), put: (k: string, v: unknown): Promise<void> => { records.set(k, v); return Promise.resolve(); } },
    locks: { run: <T,>(_name: string, work: () => Promise<T>): Promise<T> => work() },
    now: (): number => 1, report: (error: unknown): void => { throw error; },
  }).styleOf(7n);
}
const card = (name: string): HTMLElement => {
  const found: HTMLElement | undefined = screen.getAllByTestId('desk-theme').find((el: HTMLElement): boolean => within(el).queryByRole('heading', { name }) !== null);
  if (found === undefined) throw new Error(`no theme named ${name}`);
  return found;
};
const file = (name: string): File => new File(['x'], name, { type: 'application/json' });
const GOOD: string = JSON.stringify({ format: 1, id: 'com.example.round', name: 'Round', about: 'Ledge with rounder corners.', base: 'ledge', tokens: { ...BUILT_IN_LOOKS.ledge.tokens, radius: 20 } });

describe('desktop themes in the App Store', () => {
  it('lists the built-in looks and the shelf, each with a picture of itself, and says which is on your desktop', async () => {
    render(<DeskThemes port={port()} bar="baseline" />);
    expect(screen.getAllByTestId('desk-theme').map((el: HTMLElement): string => within(el).getByRole('heading').textContent ?? '')).toEqual(['Classic', 'Ledge', 'Altitude', 'Paper', 'Blueprint', 'Compact']);
    expect(document.querySelectorAll('[data-testid^="look-preview-"]')).toHaveLength(6);
    await waitFor((): void => expect(card('Ledge').dataset.inUse).toBe('true'));
    expect(within(card('Ledge')).getByTestId('desk-theme-use')).toBeDisabled();
  });
  it('puts a theme on your desktop with one button, keeps it, and takes it off again', async () => {
    const kept: StylePort = port();
    render(<DeskThemes port={kept} bar="baseline" />);
    await userEvent.click(within(card('Paper')).getByTestId('desk-theme-use'));
    await waitFor((): void => expect(card('Paper').dataset.inUse).toBe('true'));
    expect(await kept.load()).toMatchObject({ style: { id: 'net.avarok.paper', plain: false }, themes: [{ id: 'net.avarok.paper', base: 'ledge' }] });
    expect(screen.getByTestId('desk-theme-said')).toHaveTextContent('Paper is on your desktop.');
    await userEvent.click(within(card('Paper')).getByTestId('desk-theme-remove'));
    await waitFor(async (): Promise<void> => expect(await kept.load()).toEqual({ style: { id: 'ledge', plain: false }, themes: [] }));
    await waitFor((): void => expect(card('Ledge').dataset.inUse).toBe('true'));
  });
  it('a built-in look is chosen, not installed', async () => {
    const kept: StylePort = port();
    render(<DeskThemes port={kept} bar="baseline" />);
    await userEvent.click(within(card('Altitude')).getByTestId('desk-theme-use'));
    await waitFor(async (): Promise<void> => expect(await kept.load()).toEqual({ style: { id: 'altitude', plain: false }, themes: [] }));
  });
  it('takes a theme file that passes the check', async () => {
    const kept: StylePort = port();
    render(<DeskThemes port={kept} bar="baseline" readText={(): Promise<string> => Promise.resolve(GOOD)} />);
    await userEvent.upload(screen.getByTestId('desk-theme-file'), file('round.json'));
    await waitFor((): void => expect(card('Round').dataset.inUse).toBe('true'));
    expect((await kept.load()).style).toEqual({ id: 'com.example.round', plain: false });
  });
  it.each([
    ['a script', JSON.stringify({ ...JSON.parse(GOOD) as object, name: '<script>alert(1)</script>' }), /markup/],
    ['its own CSS', JSON.stringify({ ...JSON.parse(GOOD) as object, css: '.desk{display:none}' }), /no field "css"/],
    ['text nobody could read', JSON.stringify({ ...JSON.parse(GOOD) as object, tokens: { ...BUILT_IN_LOOKS.ledge.tokens, tint: 70 } }), /4\.5:1/],
    ['a built-in look\'s name', JSON.stringify({ ...JSON.parse(GOOD) as object, id: 'citadel.ledge' }), /built-in/],
    ['something that is not a theme', '<html></html>', /not a theme file/],
  ])('refuses a file with %s, says why, and keeps nothing', async (_what: string, text: string, why: RegExp) => {
    const kept: StylePort = port();
    render(<DeskThemes port={kept} bar="baseline" readText={(): Promise<string> => Promise.resolve(text)} />);
    await userEvent.upload(screen.getByTestId('desk-theme-file'), file('bad.json'));
    expect(await screen.findByTestId('desk-theme-refused')).toHaveTextContent(why);
    expect(await kept.load()).toEqual({ style: null, themes: [] });
    expect(screen.getAllByTestId('desk-theme')).toHaveLength(6);
  });
  it('refuses a file that cannot be read, says so, and keeps nothing', async () => {
    const kept: StylePort = port();
    render(<DeskThemes port={kept} bar="baseline" readText={(): Promise<string> => Promise.reject(new Error('NotReadableError'))} />);
    await userEvent.upload(screen.getByTestId('desk-theme-file'), file('gone.json'));
    expect(await screen.findByTestId('desk-theme-refused')).toHaveTextContent(/gone\.json.*could not be read/);
    expect(await kept.load()).toEqual({ style: null, themes: [] });
  });
});
