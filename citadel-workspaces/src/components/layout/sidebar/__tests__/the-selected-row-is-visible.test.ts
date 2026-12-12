/**
 * The sidebar's "you are here" has to be visible, and it has to be one thing.
 *
 * Every row in the sidebar -- tree nodes, peer conversations, group
 * conversations -- marked the current one with `bg-primary-accent/20` and
 * nothing else. Composited over the sidebar's own background, measured in a
 * browser:
 *
 *   selection tint against the sidebar   1.37 : 1
 *   active text against idle text        2.86 : 1
 *
 * An outline in the accent carried it next, at 4.19:1, and was the brightest line on the screen. Now
 * the words go bolder and the icon takes the accent colour beside a soft fill, so no reader has to
 * tell two pale surfaces apart (checks-sidebar-edge.mjs measures both).
 *
 * Those numbers come from `getComputedStyle` in a real browser over the built
 * stylesheet, because a tint's contrast cannot be computed from the class name
 * and jsdom composites nothing. What THIS file pins is the property that broke
 * the first attempt, which is testable here: the two states must not both set
 * the same property and leave the stylesheet's order to decide.
 */
import { describe, it, expect } from 'vitest';
import { rowClass } from '../selected-row';

const classesOf = (isSelected: boolean): string[] => rowClass(isSelected).split(/\s+/);

describe('rowClass', () => {
  it('says it with weight and the icon as well as a fill', () => {
    expect(classesOf(true)).toEqual(expect.arrayContaining(['font-semibold', '[&>svg]:text-primary-accent']));
    expect(classesOf(false)).not.toContain('font-semibold');
  });

  it('draws no edge rule, which read as a sliver on a rounded row', () => {
    for (const selected of [true, false]) {
      expect(classesOf(selected).filter((c) => c.startsWith('border-l'))).toEqual([]);
    }
  });

  it('outlines no row, and never fights the focus ring', () => {
    // SidebarMenuButton sets ring-sidebar-ring for focus; a ring-* colour here
    // would be decided by stylesheet order against it.
    for (const selected of [true, false]) {
      expect(classesOf(selected).some((c) => c.startsWith('shadow-'))).toBe(false);
      expect(classesOf(selected).some((c) => c.startsWith('ring-'))).toBe(false);
    }
  });

  it('does not put the accent text colour on an idle row', () => {
    expect(classesOf(false)).toContain('text-foreground');
    expect(classesOf(false)).not.toContain('text-primary-accent');
  });
});
