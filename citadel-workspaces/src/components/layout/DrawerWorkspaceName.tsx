/**
 * The heading of the phone's drawer: the workspace's mark and its whole name. The top bar has room
 * for a few letters of it on a phone ("Tidewa…"), and the drawer's first row held only its close button.
 */
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { WorkspaceLogoMark } from '@/components/shared/WorkspaceLogoMark';
import { useWorkspaceLogo } from './sidebar/use-workspace-logo';

export function DrawerWorkspaceName(): JSX.Element | null {
  const { state } = useWorkspace();
  const name: string | undefined = state.workspace?.name;
  const logo: ReturnType<typeof useWorkspaceLogo> = useWorkspaceLogo(name ?? '');
  if (name === undefined || name === '') return null;
  return (
    <div className="flex min-h-[44px] min-w-0 items-center gap-3 pl-2" data-testid="drawer-workspace-name">
      <WorkspaceLogoMark logo={logo} name={name} />
      <span className="min-w-0 break-words text-base font-semibold leading-tight text-foreground">{name}</span>
    </div>
  );
}
