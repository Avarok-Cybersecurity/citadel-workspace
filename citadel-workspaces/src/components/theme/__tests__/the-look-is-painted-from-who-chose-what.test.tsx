// @vitest-environment jsdom
/**
 * The painter above every route, and the save path through it: an admin saves the workspace's look,
 * a member's window receives it in the workspace's metadata and repaints, and someone who may not
 * edit the theme is shown what it is and given nothing to change it with.
 *
 * WorkspaceService is replaced: it is the socket to the server. What the server does with the bytes
 * is held by the kernel's own test (the_workspace_look_rides_in_the_theme_envelope.rs).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { findPreset } from '@/lib/theme/presets';
import { serializeTheme } from '@/lib/theme/theme-serialization';
import { serializeThemeChoice } from '@/lib/theme/material/appearance-serialization';
import { lookStore } from '@/lib/theme/material/browser-look';
import { DEFAULT_SNAPSHOTS } from '@/lib/theme/material/default-snapshots';
import { PAINTED_KEY } from '@/lib/theme/material/look-snapshot';
import { LookSync, nothingChosen } from '../LookSync';
import { WorkspaceThemeProvider } from '../WorkspaceThemeProvider';
import { WorkspaceLookControls } from '../manager/WorkspaceLookControls';
import type { RenderResult } from '@testing-library/react';
import type { WorkspaceTheme } from '@/lib/theme/theme-types';

const sent: { bytes: Uint8Array; workspaceId: string | undefined }[] = [];
let refuse: string | null = null;
vi.mock('@/lib/workspace-service', () => ({
  default: {
    updateWorkspaceTheme: async (bytes: Uint8Array, workspaceId?: string): Promise<void> => {
      if (refuse !== null) throw new Error(refuse);
      sent.push({ bytes, workspaceId });
    },
  },
}));

const root: HTMLElement = document.documentElement;
const nord: WorkspaceTheme = findPreset('nord')!;
const workspaceWith = (metadata: Uint8Array): WorkspaceState => ({ workspace: { id: 'w', name: 'Tidewater', metadata: new TextEncoder().encode(JSON.stringify({ initialized: true, theme: JSON.parse(new TextDecoder().decode(metadata)) as unknown })) } }) as WorkspaceState;
const envelope = (bytes: Uint8Array): { v: number; theme: { id: string }; appearance?: { material: string; strength: string } } => JSON.parse(new TextDecoder().decode(bytes)) as never;

function reset(): void {
  localStorage.clear();
  sent.length = 0;
  refuse = null;
  lookStore.set({ workspace: null, previewTheme: null, previewAppearance: null, personal: {} });
  root.removeAttribute('style');
  delete root.dataset.material;
  delete root.dataset.glass;
}
beforeEach(reset);
afterEach(() => { cleanup(); reset(); });

describe('the painter', () => {
  it('with nothing chosen, paints the compiled-in default and remembers nothing', () => {
    expect(nothingChosen(lookStore.get(), localStorage)).toBe(true);
    render(<LookSync />);
    expect(root.dataset.material).toBe('glass');
    expect(root.dataset.glass).toBe('celestial');
    expect(root.style.getPropertyValue('--m-a-chrome')).toBe(DEFAULT_SNAPSHOTS.dark.vars['--m-a-chrome']);
    expect(localStorage.getItem(PAINTED_KEY)).toBeNull();
  });

  it('with an override, loads the rules, paints the look and leaves it for the next boot', async () => {
    lookStore.set({ personal: { material: 'solid' } });
    expect(nothingChosen(lookStore.get(), localStorage)).toBe(false);
    render(<LookSync />);
    await waitFor(() => expect(root.dataset.material).toBe('solid'));
    expect(JSON.parse(localStorage.getItem(PAINTED_KEY) ?? '{}')).toMatchObject({ dark: { material: 'solid' }, light: { material: 'solid' } });
    act(() => lookStore.set({ personal: {} }));
    await waitFor(() => expect(root.dataset.material).toBe('glass'));
    expect(localStorage.getItem(PAINTED_KEY)).toBeNull();
  });

  it('a workspace remembered from last time is a choice, even before its metadata arrives', () => {
    localStorage.setItem('citadel:look-workspace', JSON.stringify({ theme: nord, appearance: null }));
    expect(nothingChosen(lookStore.get(), localStorage)).toBe(false);
    expect(nothingChosen({ ...lookStore.get(), workspace: { savedTheme: null, appearance: null } }, localStorage)).toBe(true);
  });
});

describe('the workspace look, end to end in the window', () => {
  it('a member receives the look in the workspace metadata and the window repaints', async () => {
    const state: WorkspaceState = workspaceWith(serializeThemeChoice(nord, { material: 'glass', strength: 'frost' }));
    render(<WorkspaceProvider state={state}><WorkspaceThemeProvider><LookSync /></WorkspaceThemeProvider></WorkspaceProvider>);
    await waitFor(() => expect(root.dataset.glass).toBe('frost'));
    expect(lookStore.get().workspace).toMatchObject({ appearance: { material: 'glass', strength: 'frost' } });
    expect(lookStore.get().workspace?.savedTheme?.id).toBe('nord');
  });

  it('a workspace whose saved theme predates the look is painted classic, not the new default', async () => {
    render(<WorkspaceProvider state={workspaceWith(serializeTheme(nord))}><WorkspaceThemeProvider><LookSync /></WorkspaceThemeProvider></WorkspaceProvider>);
    await waitFor(() => expect(root.dataset.material).toBe('classic'));
    expect(root.style.getPropertyValue('--m-a-chrome')).toBe('');
  });

  it('an admin previews a look, saves it, and the envelope sent carries palette and look together', async () => {
    lookStore.set({ workspace: { savedTheme: nord, appearance: { material: 'glass', strength: 'mist' } } });
    render(<><LookSync /><WorkspaceLookControls canEdit workspaceId="w" /></>);
    fireEvent.click(screen.getByTestId('workspace-strength-prism'));
    expect(lookStore.get().previewAppearance).toEqual({ material: 'glass', strength: 'prism' });
    await waitFor(() => expect(root.dataset.glass).toBe('prism'));
    expect(sent).toHaveLength(0);

    fireEvent.click(screen.getByTestId('workspace-look-save'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].workspaceId).toBe('w');
    expect(envelope(sent[0].bytes)).toMatchObject({ v: 1, theme: { id: 'nord' }, appearance: { material: 'glass', strength: 'prism' } });
    await waitFor(() => expect(lookStore.get().previewAppearance).toBeNull());
    expect(lookStore.get().workspace?.appearance).toEqual({ material: 'glass', strength: 'prism' });
  });

  it('a refused save keeps the preview staged, changes nothing for the workspace, and says so', async () => {
    refuse = 'Permission denied: Themes required';
    lookStore.set({ workspace: { savedTheme: nord, appearance: { material: 'glass', strength: 'mist' } } });
    render(<WorkspaceLookControls canEdit workspaceId="w" />);
    fireEvent.click(screen.getByTestId('workspace-material-solid'));
    fireEvent.click(screen.getByTestId('workspace-look-save'));
    await waitFor(() => expect(screen.getByTestId('workspace-look-save').textContent).toBe('Save for everyone'));
    expect(sent).toHaveLength(0);
    expect(lookStore.get().workspace?.appearance).toEqual({ material: 'glass', strength: 'mist' });
    expect(lookStore.get().previewAppearance).toEqual({ material: 'solid', strength: 'mist' });
  });

  it('someone who may not edit the theme is told the look and given no control over it', () => {
    lookStore.set({ workspace: { savedTheme: nord, appearance: { material: 'glass', strength: 'frost' } } });
    render(<WorkspaceLookControls canEdit={false} workspaceId="w" />);
    expect(screen.getByTestId('workspace-look-readonly').textContent).toBe('The workspace uses Textured glass, Frost.');
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByTestId('workspace-look-save')).toBeNull();
  });

  it('leaving with an unsaved preview puts the window back on the saved look', () => {
    lookStore.set({ workspace: { savedTheme: nord, appearance: { material: 'glass', strength: 'mist' } } });
    const view: RenderResult = render(<WorkspaceLookControls canEdit workspaceId="w" />);
    fireEvent.click(screen.getByTestId('workspace-material-classic'));
    expect(lookStore.get().previewAppearance).not.toBeNull();
    view.unmount();
    expect(lookStore.get().previewAppearance).toBeNull();
  });
});
