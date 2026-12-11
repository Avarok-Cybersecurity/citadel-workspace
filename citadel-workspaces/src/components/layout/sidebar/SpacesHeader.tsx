/**
 * The heading over the spaces, with what acts on the whole list: the workspace's own menu while
 * Home is on screen (there the workspace has no row to carry it), and "+", which adds inside
 * whatever is selected. Finding a space is the top bar's search (TopBarSearch), from any screen.
 */
import type { ReactNode } from 'react';
import { SidebarGroupLabel } from '@/components/ui/sidebar';
import { AddNodeButton } from './AddNodeButton';

interface SpacesHeaderProps {
  title: string;
  /** The workspace's ⋯ menu; null away from Home, where the workspace has a row. */
  workspaceMenu: ReactNode;
  /** Null when nothing can be asked for here. */
  add: { onClick: () => void; blockedReason: string | null; label: string } | null;
}

export function SpacesHeader({ title, workspaceMenu, add }: SpacesHeaderProps): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2 px-3 mb-2">
      <SidebarGroupLabel className="text-primary-accent font-semibold m-0 px-0 min-w-0 shrink truncate" title={title}>
        {title}
      </SidebarGroupLabel>
      <div className="flex shrink-0 items-center gap-1">
        {workspaceMenu !== null && <span data-testid="workspace-actions" className="flex items-center">{workspaceMenu}</span>}
        {add && <AddNodeButton onClick={add.onClick} blockedReason={add.blockedReason} label={add.label} testId="add-node-button" />}
      </div>
    </div>
  );
}
