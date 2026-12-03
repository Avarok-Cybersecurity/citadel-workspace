/**
 * How much of a ribbon toolbar stays in its one row: its controls in order, as many as fit beside
 * the "More" button, which holds the rest (a group may be split there). Never a later control
 * ahead of an earlier one: what is in More is exactly what comes after the row. Pure, over widths
 * RibbonOverflowToolbar measures.
 */

export interface OverflowGroup {
  /** The group's own width beyond its controls: padding and its divider. */
  readonly chrome: number;
  /** Each control's width, in order. */
  readonly controls: readonly number[];
  /** The space between two of its controls. */
  readonly gap: number;
}

export interface OverflowInput {
  readonly groups: readonly OverflowGroup[];
  /** The row's width. */
  readonly available: number;
  /** The More button's width. */
  readonly more: number;
  /** The space between two items of the row (groups, and More). */
  readonly gap: number;
}

function width(value: number, what: string): number {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${what} is not a width: ${value}`);
  return value;
}

const groupWidth = (g: OverflowGroup): number => g.chrome + g.controls.reduce((sum: number, w: number): number => sum + w, 0) + g.gap * Math.max(0, g.controls.length - 1);

/** How many of each group's leading controls the row shows. */
export function overflowSplit({ groups, available, more, gap }: OverflowInput): number[] {
  width(available, 'the row');
  width(more, 'More');
  width(gap, 'the gap');
  groups.forEach((g: OverflowGroup, i: number): void => {
    width(g.chrome, `group ${i}'s chrome`);
    width(g.gap, `group ${i}'s gap`);
    g.controls.forEach((w: number, j: number): number => width(w, `group ${i} control ${j}`));
  });
  const whole: number = groups.reduce((sum: number, g: OverflowGroup, i: number): number => sum + groupWidth(g) + (i > 0 ? gap : 0), 0);
  if (whole <= available) return groups.map((g: OverflowGroup): number => g.controls.length);

  const budget: number = available - more - gap;
  const counts: number[] = groups.map((): number => 0);
  let used: number = 0;
  for (const [i, g] of groups.entries()) {
    let end: number = used + (used > 0 ? gap : 0) + g.chrome;
    let count: number = 0;
    for (const w of g.controls) {
      const next: number = end + (count > 0 ? g.gap : 0) + w;
      if (next > budget) break;
      end = next;
      count += 1;
    }
    if (count === 0) break;
    counts[i] = count;
    used = end;
    if (count < g.controls.length) break;
  }
  return counts;
}
