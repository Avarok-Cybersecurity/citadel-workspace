/**
 * The heading over the spaces, with what acts on the whole list: the filter, the workspace's own
 * menu while Home is on screen (there the workspace has no row to carry it), and "+", which adds
 * inside whatever is selected.
 */
import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SidebarGroupLabel } from '@/components/ui/sidebar';
import { AddNodeButton } from './AddNodeButton';

interface SpacesHeaderProps {
  title: string;
  /** Null when there is nothing to filter. */
  filter: { open: boolean; onToggle: () => void } | null;
  /** The workspace's ⋯ menu; null away from Home, where the workspace has a row. */
  workspaceMenu: ReactNode;
  /** Null when nothing can be asked for here. */
  add: { onClick: () => void; blockedReason: string | null; label: string } | null;
}

export function SpacesHeader({ title, filter, workspaceMenu, add }: SpacesHeaderProps): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2 px-3 mb-2">
      <SidebarGroupLabel className="text-primary-accent font-semibold m-0 px-0 min-w-0 shrink truncate" title={title}>
        {title}
      </SidebarGroupLabel>
      <div className="flex shrink-0 items-center gap-1">
        {filter && (
          <Button
            variant="ghost"
            size="icon"
            className="tap-target h-6 w-6 text-primary-accent hover:bg-primary-accent/15 hover:text-foreground"
            onClick={filter.onToggle}
            aria-label={filter.open ? 'Close the filter' : 'Filter the spaces'}
            aria-expanded={filter.open}
            data-testid="tree-search-toggle"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
        {workspaceMenu !== null && <span data-testid="workspace-actions" className="flex items-center">{workspaceMenu}</span>}
        {add && <AddNodeButton onClick={add.onClick} blockedReason={add.blockedReason} label={add.label} testId="add-node-button" />}
      </div>
    </div>
  );
}
