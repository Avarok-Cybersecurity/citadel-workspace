/** Where an app opens from a desktop is a reading of its declared surfaces alone. */
import { describe, expect, it } from 'vitest';
import { deskPlacementOf } from '../app-placement';

describe('an app opened from a desktop', () => {
  it('opens in a window when it declares a surface that fills a pane', () => {
    expect(deskPlacementOf(['node_tab'])).toEqual({ kind: 'window', surface: 'node_tab' });
    expect(deskPlacementOf(['chat_card', 'side_panel'])).toEqual({ kind: 'window', surface: 'side_panel' });
    expect(deskPlacementOf(['canvas_pane'])).toEqual({ kind: 'window', surface: 'canvas_pane' });
    expect(deskPlacementOf(['node_page'])).toEqual({ kind: 'window', surface: 'node_page' });
  });

  it('is drawn as the surface made for a window first, then as its tab, whatever order it declares them in', () => {
    expect(deskPlacementOf(['desktop_window'])).toEqual({ kind: 'window', surface: 'desktop_window' });
    expect(deskPlacementOf(['node_page', 'node_tab', 'desktop_window'])).toEqual({ kind: 'window', surface: 'desktop_window' });
    expect(deskPlacementOf(['canvas_pane', 'side_panel', 'node_tab'])).toEqual({ kind: 'window', surface: 'node_tab' });
  });

  it('has no place there when all it declares is a card, a button or a zone of a page', () => {
    expect(deskPlacementOf(['chat_card', 'top_bar', 'md_zone'])).toEqual({ kind: 'none' });
    expect(deskPlacementOf([])).toEqual({ kind: 'none' });
  });
});
