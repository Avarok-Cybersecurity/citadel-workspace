/**
 * The "Desktop style" dialog: two things to choose, each in a group of its own. A look (Classic,
 * Ledge, Altitude) and a start bar; any bar goes with any look, so each group is drawn in what
 * the other has chosen. Nothing is mocked: the dialog is handed what is chosen and says what was pressed.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { BAR_IDS, type BarId } from '@/lib/desktop/bars/bar-spec';
import { BUILT_IN_BARS } from '@/lib/desktop/bars/builtin';
import type { KeptStyle } from '@/lib/desktop/desk-memory';
import { LookPicker } from '../looks/LookPicker';

interface Shown { readonly onChoose: Mock<(style: KeptStyle) => void>; readonly onBar: Mock<(id: BarId) => void>; readonly user: UserEvent }
async function shown(look: string, bar: BarId): Promise<Shown> {
  const onChoose: Shown['onChoose'] = vi.fn<(style: KeptStyle) => void>();
  const onBar: Shown['onBar'] = vi.fn<(id: BarId) => void>();
  render(<LookPicker open onOpenChange={(): void => undefined} chosen={{ id: look, plain: false }} themes={[]} onChoose={onChoose} bar={bar} onBar={onBar} onMore={(): void => undefined} />);
  await screen.findByRole('radiogroup', { name: 'Look' });
  return { onChoose, onBar, user: userEvent.setup() };
}
const names = (group: HTMLElement): string[] => within(group).getAllByRole('radio').map((el: HTMLElement): string => el.dataset.name ?? '');

describe('the desktop style', () => {
  it('is two groups: the looks, and the start bars', async () => {
    await shown('ledge', 'baseline');
    expect(names(screen.getByRole('radiogroup', { name: 'Look' }))).toEqual(['Classic', 'Ledge', 'Altitude']);
    expect(names(screen.getByRole('radiogroup', { name: 'Start bar' }))).toEqual(BAR_IDS.map((id: BarId): string => BUILT_IN_BARS[id].name));
  });
  it('says which of each is in use, and only that one is a tab stop', async () => {
    await shown('altitude', 'baseline');
    for (const [group, on] of [['Look', 'Altitude'], ['Start bar', 'Baseline']] as const) {
      const radios: HTMLElement[] = within(screen.getByRole('radiogroup', { name: group })).getAllByRole('radio');
      expect(radios.filter((r: HTMLElement): boolean => r.getAttribute('aria-checked') === 'true').map((r: HTMLElement): string => r.dataset.name ?? '')).toEqual([on]);
      expect(radios.filter((r: HTMLElement): boolean => r.tabIndex === 0).map((r: HTMLElement): string => r.dataset.name ?? '')).toEqual([on]);
    }
  });
  it('draws every look with the bar in use, and every bar in the look in use', async () => {
    await shown('classic', 'baseline');
    const pictures = (group: string): HTMLElement[] => [...screen.getByRole('radiogroup', { name: group }).querySelectorAll<HTMLElement>('[data-testid^="look-preview-"]')];
    expect(pictures('Look').map((p: HTMLElement): string => `${p.dataset.look}+${p.dataset.bar}`)).toEqual(['classic+baseline', 'ledge+baseline', 'altitude+baseline']);
    expect(pictures('Start bar').map((p: HTMLElement): string => `${p.dataset.look}+${p.dataset.bar}`)).toEqual(BAR_IDS.map((id: BarId): string => `classic+${id}`));
  });
  it('a press chooses a look and leaves the bar, and the other way round', async () => {
    const { onChoose, onBar, user } = await shown('ledge', 'baseline');
    await user.click(screen.getByTestId('desk-style-altitude'));
    expect(onChoose).toHaveBeenCalledWith({ id: 'altitude', plain: false });
    expect(onBar).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('desk-bar-baseline'));
    expect(onBar).toHaveBeenCalledWith('baseline');
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
  it('arrows walk a group and choose as they go, round its ends; Home and End go to them', async () => {
    const { onChoose, user } = await shown('ledge', 'baseline');
    screen.getByTestId('desk-style-ledge').focus();
    await user.keyboard('{ArrowRight}');
    expect(onChoose).toHaveBeenLastCalledWith({ id: 'altitude', plain: false });
    expect(screen.getByTestId('desk-style-altitude')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(onChoose).toHaveBeenLastCalledWith({ id: 'classic', plain: false });
    await user.keyboard('{End}');
    expect(onChoose).toHaveBeenLastCalledWith({ id: 'altitude', plain: false });
    await user.keyboard('{Home}');
    expect(onChoose).toHaveBeenLastCalledWith({ id: 'classic', plain: false });
    await user.keyboard('{ArrowUp}');
    expect(onChoose).toHaveBeenLastCalledWith({ id: 'altitude', plain: false });
  });
});
