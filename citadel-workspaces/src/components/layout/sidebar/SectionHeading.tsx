/**
 * The heading over a section of the sidebar: quiet words, then what acts on the whole section.
 *
 * One for all of them. Each section had drawn its own, in the accent colour and with its buttons at its
 * own distance from the edge, so the headings were louder than the places under them. The buttons'
 * middles stand in the column the rows end in (sidebar-row-layout.ts).
 */
import type { ReactNode } from 'react';
import { SidebarGroupLabel } from '@/components/ui/sidebar';

interface SectionHeadingProps {
  title: string;
  /** Beside the words: a count that asks for attention. */
  badge?: ReactNode;
  /** HEADING_CONTROL buttons. */
  children?: ReactNode;
}

export function SectionHeading({ title, badge, children }: SectionHeadingProps): JSX.Element {
  return (
    <div className="flex min-h-[28px] items-center justify-between gap-[8px] pl-[10px] pr-[2px] coarse:pr-0" data-testid="sidebar-heading">
      <div className="flex min-w-0 items-center gap-[8px]">
        <SidebarGroupLabel className="m-0 h-auto min-w-0 shrink truncate px-0 text-xs font-semibold tracking-[0.01em] text-muted-foreground" title={title}>{title}</SidebarGroupLabel>
        {badge}
      </div>
      {children !== undefined && <div className="flex shrink-0 items-center">{children}</div>}
    </div>
  );
}

/** A section: its heading and its rows, 2px apart; the gap between sections is the list's (SidebarNav). */
export const SECTION: string = 'shrink-0 gap-[2px] p-0';
