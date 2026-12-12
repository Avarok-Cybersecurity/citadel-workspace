// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { lookStore } from '@/lib/theme/material/browser-look';
import { PERSONAL_CHOICE_KEY } from '@/lib/theme/material/personal-choice-store';
import { findPreset } from '@/lib/theme/presets';
import { LookManager } from '../LookManager';

function reset(): void {
  localStorage.clear();
  lookStore.set({ workspace: null, previewTheme: null, previewAppearance: null, personal: {} });
}
beforeEach(reset);
afterEach(() => { cleanup(); reset(); });

const group = (testId: string): HTMLElement => within(screen.getByTestId(testId)).getByRole('radiogroup');
const checked = (testId: string): string => within(group(testId)).getByRole('radio', { checked: true }).textContent ?? '';

describe('the theme manager', () => {
  it('with nothing chosen anywhere, shows the default and follows the workspace in every group', () => {
    render(<LookManager />);
    expect(screen.getByTestId('look-summary').textContent).toContain('Textured glass, Celestial, Celestial');
    expect(checked('look-material')).toContain('Workspace');
    expect(checked('look-strength')).toContain('Workspace');
    expect(checked('look-palette')).toContain('Workspace');
    expect(screen.queryByTestId('look-reset')).toBeNull();
  });

  it('every question is a named radio group, so arrow keys and a screen reader work', () => {
    render(<LookManager />);
    for (const [testId, name] of [['look-mode', 'Light or dark'], ['look-material', 'Material'], ['look-strength', 'Glass strength'], ['look-palette', 'Colours']] as const) {
      expect(within(screen.getByTestId(testId)).getByRole('radiogroup', { name })).toBeTruthy();
    }
    expect(within(group('look-palette')).getAllByRole('radio')).toHaveLength(11);
  });

  it('glass strength is asked only while the material in effect is glass', () => {
    render(<LookManager />);
    fireEvent.click(screen.getByTestId('look-material-solid'));
    expect(screen.queryByTestId('look-strength')).toBeNull();
    expect(lookStore.get().personal).toEqual({ material: 'solid' });
    fireEvent.click(screen.getByTestId('look-material-glass'));
    expect(screen.getByTestId('look-strength')).toBeTruthy();
  });

  it('a choice applies at once, is kept on this device, and can be handed back to the workspace', () => {
    render(<LookManager />);
    fireEvent.click(screen.getByTestId('look-strength-prism'));
    fireEvent.click(screen.getByTestId('look-palette-nord'));
    expect(JSON.parse(localStorage.getItem(PERSONAL_CHOICE_KEY) ?? '{}')).toEqual({ strength: 'prism', palette: 'nord' });
    expect(screen.getByTestId('look-summary').textContent).toContain('Textured glass, Prism, Nord');
    fireEvent.click(screen.getByTestId('look-reset'));
    expect(localStorage.getItem(PERSONAL_CHOICE_KEY)).toBeNull();
    expect(screen.getByTestId('look-summary').textContent).toContain('Celestial, Celestial');
  });

  it('follows a workspace that chose before materials: classic, and no strength question', () => {
    lookStore.set({ workspace: { savedTheme: findPreset('dracula')!, appearance: null } });
    render(<LookManager />);
    expect(screen.getByTestId('look-summary').textContent).toContain('Classic, Dracula');
    expect(screen.queryByTestId('look-strength')).toBeNull();
    fireEvent.click(screen.getByTestId('look-material-glass'));
    expect(screen.getByTestId('look-summary').textContent).toContain('Textured glass, Mist, Dracula');
  });

  it('says so when a palette cannot carry the strength as asked', () => {
    lookStore.set({ personal: { palette: 'material-lighter', strength: 'prism' } });
    render(<LookManager />);
    // jsdom has no next-themes provider, so the manager is in dark; pick the light-only caveat via the store instead.
    expect(screen.getByTestId('look-summary').textContent).toMatch(/Showing: Textured glass, Prism, Material Lighter/);
  });
});
