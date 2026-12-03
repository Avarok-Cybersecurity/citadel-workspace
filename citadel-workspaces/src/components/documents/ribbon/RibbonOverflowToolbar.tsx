/**
 * A ribbon tab's toolbar in ONE row beside the ribbon's tabs: the leading groups that fit, then a
 * "More" button whose popover holds the rest, in the same order and as the same controls. Nothing
 * is dropped: what does not fit is one press (or Enter on More) away, and the toolbar's arrow keys
 * reach More like any other control. At phone width (`compact`) the toolbar wraps as it always
 * did, its groups folded to buttons (RibbonGroup).
 *
 * Each control's width is measured while it is in the row and remembered, so a control in More can
 * be brought back when the row grows; how many fit is toolbar-overflow's pure decision. A group may
 * be split: its leading controls in the row, the rest first in More.
 */
import { Children, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { RibbonPopover, RibbonToolbar } from './RibbonToolbar';
import { useRibbon } from './ribbon-context';
import { overflowSplit } from './toolbar-overflow';
import { OverflowSliceContext, type OverflowSlice } from './overflow-context';

/** The More button's width before it has been drawn once: its icon and word at the ribbon's size. */
const MORE_BEFORE_MEASURED_PX: number = 88;

interface RibbonOverflowToolbarProps {
  readonly label: string;
  readonly testId: string;
  readonly children: ReactNode;
}

export function RibbonOverflowToolbar({ label, testId, children }: RibbonOverflowToolbarProps): JSX.Element {
  const { compact } = useRibbon();
  if (compact) return <RibbonToolbar label={label} testId={testId}>{children}</RibbonToolbar>;
  return <OneRow label={label} testId={testId}>{children}</OneRow>;
}

/** The toolbar element inside the row. */
const toolbarIn = (row: HTMLElement): HTMLElement | null => row.querySelector<HTMLElement>(':scope > [role="toolbar"]');

const gapOf = (element: Element): number => {
  const gap: number = Number.parseFloat(getComputedStyle(element).columnGap);
  return Number.isNaN(gap) ? 0 : gap; // 'normal' in a flex row is no gap
};

/** A control's drawn width: its wrapper has no box of its own (display: contents), so its elements' extent. */
function controlWidth(wrapper: Element): number {
  const boxes: DOMRect[] = [...wrapper.children].map((child: Element): DOMRect => child.getBoundingClientRect());
  if (boxes.length === 0) return 0;
  return Math.max(...boxes.map((b: DOMRect): number => b.right)) - Math.min(...boxes.map((b: DOMRect): number => b.left));
}

/** What the row has measured of each group: kept while a control is in More, to bring it back. */
interface Measured {
  chrome: number;
  gap: number;
  controls: number[];
}

function OneRow({ label, testId, children }: RibbonOverflowToolbarProps): JSX.Element {
  const items: ReactNode[] = Children.toArray(children);
  const groupCount: number = items.length;
  const row: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const measured: MutableRefObject<Measured[]> = useRef<Measured[]>([]);
  const more: MutableRefObject<number> = useRef<number>(MORE_BEFORE_MEASURED_PX);
  const [counts, setCounts] = useState<readonly number[] | null>(null);
  const [resized, remeasure] = useState<number>(0);

  // Before paint, whenever the split or a size changed: remember what the row draws, then decide what it keeps.
  useLayoutEffect((): void => {
    const element: HTMLDivElement | null = row.current;
    const toolbar: HTMLElement | null = element === null ? null : toolbarIn(element);
    if (element === null || toolbar === null) return;
    for (const group of toolbar.querySelectorAll<HTMLElement>(':scope > [data-overflow-group]')) {
      const index: number = Number(group.dataset.overflowGroup);
      const kept: Measured = measured.current[index] ?? { chrome: 0, gap: 0, controls: [] };
      const wrappers: Element[] = [...group.querySelectorAll(':scope > [data-overflow-control]')];
      wrappers.forEach((wrapper: Element, i: number): void => { kept.controls[i] = controlWidth(wrapper); });
      kept.gap = gapOf(group);
      const drawn: number = kept.controls.slice(0, wrappers.length).reduce((sum: number, w: number): number => sum + w, 0);
      kept.chrome = Math.max(0, group.getBoundingClientRect().width - drawn - kept.gap * Math.max(0, wrappers.length - 1));
      measured.current[index] = kept;
    }
    const moreButton: Element | null = toolbar.querySelector(':scope > [data-testid$="-more-open"]');
    if (moreButton !== null) more.current = moreButton.getBoundingClientRect().width;
    // Until every group has been drawn whole once (the first render), there is nothing to decide from.
    if (counts === null) {
      setCounts(Array.from({ length: groupCount }, (_: unknown, i: number): number => measured.current[i]?.controls.length ?? 0));
      return;
    }
    const next: number[] = overflowSplit({ groups: Array.from({ length: groupCount }, (_: unknown, i: number): Measured => measured.current[i]), available: element.clientWidth, more: more.current, gap: gapOf(toolbar) });
    if (next.some((n: number, i: number): boolean => n !== counts[i])) setCounts(next);
  }, [counts, groupCount, resized]);

  // The row and its groups change size (the window, the dock, a wider font name): decide again.
  useEffect((): (() => void) => {
    const element: HTMLDivElement | null = row.current;
    const toolbar: HTMLElement | null = element === null ? null : toolbarIn(element);
    if (element === null || toolbar === null) return (): void => undefined;
    const observer: ResizeObserver = new ResizeObserver((): void => remeasure((n: number): number => n + 1));
    observer.observe(element);
    for (const group of toolbar.querySelectorAll(':scope > [data-overflow-group]')) observer.observe(group);
    return (): void => observer.disconnect();
  }, [counts]);

  const countOf = (i: number): number => counts?.[i] ?? Number.MAX_SAFE_INTEGER;
  const hidden: boolean = counts !== null && items.some((_: ReactNode, i: number): boolean => countOf(i) < (measured.current[i]?.controls.length ?? 0));
  const place = (where: OverflowSlice['place']): ReactNode[] => items.map((item: ReactNode, i: number): JSX.Element => (
    <OverflowSliceContext.Provider key={i} value={{ place: where, index: i, count: countOf(i) }}>{item}</OverflowSliceContext.Provider>
  ));

  return (
    <div ref={row} className="flex min-w-0 flex-1 items-center" data-testid={`${testId}-row`}>
      <RibbonToolbar label={label} testId={testId} className="flex-nowrap">
        {place('row')}
        {hidden && (
          <RibbonPopover label={`More ${label} controls`} text="More" testId={`${testId}-more`} icon={MoreHorizontal}>
            {place('more')}
          </RibbonPopover>
        )}
      </RibbonToolbar>
    </div>
  );
}
