/**
 * The workspace's mark: the uploaded icon (metadata `logo`), else the theme's emoji, else initials.
 * Derived, not stored: a rename or a new icon re-renders it with nothing to keep in step. One reader
 * for the top bar's switcher and the phone drawer's heading.
 */
import { useMemo } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getWorkspaceLogo, type WorkspaceLogo } from '@/lib/workspace-metadata-service';
import { workspaceLogoOf } from '@/lib/workspace-metadata/workspace-logo';
import { useWorkspaceTheme } from '@/lib/theme/workspace-theme-context';

export function useWorkspaceLogo(name: string): WorkspaceLogo {
  const { state } = useWorkspace();
  const { theme } = useWorkspaceTheme();
  return useMemo(
    (): WorkspaceLogo => getWorkspaceLogo(name, theme.icon, workspaceLogoOf(state.workspace?.metadata)),
    [name, theme.icon, state.workspace?.metadata],
  );
}
