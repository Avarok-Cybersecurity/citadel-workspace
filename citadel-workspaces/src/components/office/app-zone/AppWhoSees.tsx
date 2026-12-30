/** The frame's line over every app: who can open it and what each of them sees, in the workspace's words (who-sees.ts). */
import { Users, User } from 'lucide-react';
import type { AppInstall, AppManifest } from 'citadel-workspace-client-ts';
import { scopeKindOf } from '@/lib/citadel-apps/chat-scope';
import { factsOfInstall, frameLine } from '@/lib/citadel-apps/who-sees';

export function AppWhoSees({ install, manifest }: { install: AppInstall; manifest: AppManifest }): JSX.Element {
  const Icon: typeof Users = scopeKindOf(install.scope) === 'self' ? User : Users;
  return (
    <p className="flex flex-shrink-0 items-start gap-[8px] border-b border-border bg-surface px-[16px] py-[6px] text-xs text-muted-foreground" data-testid="app-who-sees">
      <Icon className="mt-[1px] h-[14px] w-[14px] shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{frameLine(install.scope, factsOfInstall(manifest, install))}</span>
    </p>
  );
}
