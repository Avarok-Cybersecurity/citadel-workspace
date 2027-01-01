/**
 * The published page as Home shows it: the workspace's header, the switch between its two pages,
 * and this session's requests. The I/O half; PublishedPage draws.
 */
import { useMemo } from 'react';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useDomainMembers } from '@/hooks/use-domain-members';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { publishingApi } from '@/lib/publishing/publishing-wire';
import type { PublishingApi } from '@/lib/publishing/types';
import { rosterDisplayName } from '@/lib/roster-display-name';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { HomePageSwitch } from './HomePageSwitch';
import { PublishedPage } from './PublishedPage';
import type { PublishingStanding } from './use-publishing-standing';

const NOT_THIS_PAGE: string = 'The internal page is edited on its own side of the switch';

export default function PublishedPageView({ workspaceName, standing }: { workspaceName: string; standing: PublishingStanding }): JSX.Element {
  const { state } = useWorkspace();
  const roster: ReturnType<typeof useDomainMembers> = useDomainMembers(WORKSPACE_ROOT_ID);
  const cid: bigint | undefined = useTabIdentity()?.cid;
  const api: PublishingApi | null = useMemo((): PublishingApi | null => (cid === undefined ? null : publishingApi(cid, WORKSPACE_ROOT_ID)), [cid]);
  return (
    <OfficeLayout title={workspaceName} nodeId={null} roster={roster} isEditing={false} onEditToggle={(): void => undefined} canEdit={false} editDeniedReason={NOT_THIS_PAGE}>
      <div className="h-full overflow-y-auto">
        <HomePageSwitch showing="published" />
        {api !== null && (
          <PublishedPage key={cid?.toString()} api={api} workspaceName={workspaceName} canEdit={standing.canEdit} canPublish={standing.canPublish}
            nameOf={(username: string): string => rosterDisplayName(state.members, username) ?? username} />
        )}
      </div>
    </OfficeLayout>
  );
}
