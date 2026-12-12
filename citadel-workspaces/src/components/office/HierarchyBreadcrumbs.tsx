/**
 * Where you are in the hierarchy, and a way back up it: … › parent › here.
 *
 * The workspace is not repeated here: its name is in the top bar right above, and Home is in the
 * sidebar. Ancestors are buttons that open that level the way the sidebar does (`onSelect` is
 * use-select-node's select); the current level is the page's heading, plain text marked
 * `aria-current`. Below `md` only the current name is drawn: the row is the name's, beside the
 * member count, and the way up is the sidebar's. Each name truncates rather than pushing the actions off.
 * Gaps and targets are in px: the root font is 14px, so rem sizes shrink.
 *
 * Names come from the path (lib/domain-path.ts), which takes them from the live
 * tree; nothing here knows what any level is called.
 */
import { ChevronRight } from 'lucide-react';
import type { DomainLevel } from '@/lib/domain-path';

interface HierarchyBreadcrumbsProps {
  /** From the workspace down to the current level, inclusive. */
  path: readonly DomainLevel[];
  /** The current level's name as the page shows it. */
  current: string;
  onSelect: (levelId: string) => void;
  /** The current name is not squeezed below this (use-top-bar-room.ts); 0 lets it truncate freely. */
  currentMinPx: number;
}

function Separator(): JSX.Element {
  return <ChevronRight className="h-[14px] w-[14px] shrink-0 text-muted-foreground" aria-hidden="true" />;
}

export function HierarchyBreadcrumbs({ path, current, onSelect, currentMinPx }: HierarchyBreadcrumbsProps): JSX.Element {
  const ancestors: readonly DomainLevel[] = path.slice(1, -1);
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 shrink" data-testid="hierarchy-breadcrumbs">
      <ol className="flex min-w-0 items-center gap-[6px]">
        {/* An ancestor shrinks to no less than its button's 28px, the 6px gap and the 14px chevron. */}
        {ancestors.map((level: DomainLevel) => (
          <li key={level.id} className="hidden min-w-[48px] shrink items-center gap-[6px] md:flex" data-testid="breadcrumb-ancestor">
            <button
              type="button"
              onClick={(): void => onSelect(level.id)}
              title={[level.kind, level.name].filter(Boolean).join(' ')}
              className="min-h-[28px] min-w-[28px] coarse:min-h-[44px] coarse:min-w-[44px] max-w-[180px] truncate rounded px-1 text-sm text-muted-foreground transition-colors hover:text-primary-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {level.name}
            </button>
            <Separator />
          </li>
        ))}
        <li className="flex min-w-0 items-center" style={{ minWidth: currentMinPx }}>
          <h1 aria-current="page" className="truncate text-[length:calc(17rem/14)] font-bold leading-[1.3] tracking-[-0.018em] text-foreground" data-testid="breadcrumb-current">{current}</h1>
        </li>
      </ol>
    </nav>
  );
}
