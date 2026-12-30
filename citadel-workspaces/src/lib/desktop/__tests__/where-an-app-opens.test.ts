/** Where an app opens from a desktop is a reading of its declared surfaces alone. */
import { describe, expect, it } from 'vitest';
import { deskPlacementOf } from '../app-placement';

describe('an app opened from a desktop', () => {
  it('opens in a window when it declares a surface that fills a pane', () => {
    expect(deskPlacementOf(['node_tab'])).toEqual({ kind: 'window' });
    expect(deskPlacementOf(['chat_card', 'side_panel'])).toEqual({ kind: 'window' });
    expect(deskPlacementOf(['canvas_pane'])).toEqual({ kind: 'window' });
    expect(deskPlacementOf(['node_page'])).toEqual({ kind: 'window' });
  });

  it('has no place there when all it declares is a card, a button or a zone of a page', () => {
    expect(deskPlacementOf(['chat_card', 'top_bar', 'md_zone'])).toEqual({ kind: 'none' });
    expect(deskPlacementOf([])).toEqual({ kind: 'none' });
  });
});
