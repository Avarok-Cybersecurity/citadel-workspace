/** What this person may do with the workspace's published page: known answers only, so nothing is offered and then refused. */
import { usePermission } from '@/hooks/use-permission';
import { confirms } from '@/hooks/use-permission-result';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

export interface PublishingStanding {
  canEdit: boolean;
  canPublish: boolean;
}

export function usePublishingStanding(): PublishingStanding {
  return {
    canEdit: confirms(usePermission(WORKSPACE_ROOT_ID, 'EditPublishPage')),
    canPublish: confirms(usePermission(WORKSPACE_ROOT_ID, 'PublishPage')),
  };
}
