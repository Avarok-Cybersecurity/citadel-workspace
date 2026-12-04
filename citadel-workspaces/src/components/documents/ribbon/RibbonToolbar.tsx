/**
 * A ribbon tab's toolbar and its groups. At desktop widths a group is its controls in a row;
 * at phone width (`compact`) each group collapses to one button whose popover holds the same
 * controls in a toolbar of their own, so the ribbon never scrolls the page sideways.
 */
import { Children, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { RibbonButton } from './RibbonButton';
import { useRibbon } from './ribbon-context';
import { useOverflowSlice, type OverflowSlice } from './overflow-context';
import { useRovingFocus, type RovingFocus } from './use-roving-focus';

export function RibbonToolbar({ label, testId, vertical, className, children }: { label: string; testId: string; vertical?: boolean; className?: string; children: ReactNode }): JSX.Element {
  const roving: RovingFocus = useRovingFocus();
  return (
    <div
      ref={roving.ref}
      role="toolbar"
      aria-label={label}
      aria-orientation={vertical === true ? 'vertical' : 'horizontal'}
      data-testid={testId}
      onKeyDown={roving.onKeyDown}
      onFocus={roving.onFocus}
      className={cn('flex min-w-0 gap-1', vertical === true ? 'flex-col items-stretch' : 'flex-wrap items-center', className)}
    >
      {children}
    </div>
  );
}

export interface RibbonGroupProps {
  readonly label: string;
  readonly testId: string;
  /** The collapsed group's button icon. */
  readonly icon: LucideIcon;
  /** Whether the group folds into one button at phone width; a group of one or two controls does not. */
  readonly collapses: boolean;
  readonly children: ReactNode;
}

export function RibbonGroup({ label, testId, icon, collapses, children }: RibbonGroupProps): JSX.Element | null {
  const { compact } = useRibbon();
  const slice: OverflowSlice | null = useOverflowSlice();
  if (slice !== null) return <SlicedGroup label={label} testId={testId} slice={slice}>{children}</SlicedGroup>;
  if (!compact || !collapses) {
    return (
      <div role="group" aria-label={label} data-testid={testId} className="flex items-center gap-0.5 border-r border-border pr-1 last:border-r-0">
        {children}
      </div>
    );
  }
  return <RibbonPopover label={label} text={label} testId={testId} icon={icon}>{children}</RibbonPopover>;
}

/**
 * A group in a one-row toolbar: its first `count` controls in the row (measurable one by one:
 * each in a box-less `display: contents` wrapper), or the rest in More. A part with no controls
 * draws nothing. The row's part carries the group's test id; More's, the id with `-rest` while
 * the row holds part of it.
 */
function SlicedGroup({ label, testId, slice, children }: { label: string; testId: string; slice: OverflowSlice; children: ReactNode }): JSX.Element | null {
  const controls: ReactNode[] = Children.toArray(children);
  const inRow: boolean = slice.place === 'row';
  const shown: ReactNode[] = inRow ? controls.slice(0, slice.count) : controls.slice(slice.count);
  if (shown.length === 0) return null;
  return (
    <div role="group" aria-label={label} data-testid={inRow || slice.count === 0 ? testId : `${testId}-rest`} data-overflow-group={inRow ? slice.index : undefined}
      className="flex items-center gap-0.5 border-r border-border pr-1 last:border-r-0">
      {inRow ? shown.map((control: ReactNode, i: number): JSX.Element => <span key={i} className="contents" data-overflow-control="">{control}</span>) : shown}
    </div>
  );
}

export interface RibbonPopoverProps {
  /** The toolbar's name inside the popover, and the button's. */
  readonly label: string;
  /** The words on the button. */
  readonly text: string;
  /** The popover's toolbar; its button is `${testId}-open`. */
  readonly testId: string;
  readonly icon: LucideIcon;
  readonly children: ReactNode;
}

/** A button whose popover holds controls in a toolbar of their own: a collapsed group, or the toolbar's More. */
export function RibbonPopover({ label, text, testId, icon, children }: RibbonPopoverProps): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <RibbonButton testId={`${testId}-open`} label={label} icon={icon} text={text} />
      </PopoverTrigger>
      {/* Focus lands on the popover, not its first control, so that control's tooltip does not open over its neighbours. */}
      <PopoverContent align="start" collisionPadding={16} className="w-auto max-w-[calc(100vw-32px)] p-2" tabIndex={-1}
        onOpenAutoFocus={(e: Event): void => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}
        // Its toolbar is one Tab stop, so Tab would only cycle there: Tab leaves, back to the group's button.
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>): void => { if (e.key === 'Tab') { e.preventDefault(); setOpen(false); } }}>
        <RibbonToolbar label={label} testId={testId}>
          {children}
        </RibbonToolbar>
      </PopoverContent>
    </Popover>
  );
}
