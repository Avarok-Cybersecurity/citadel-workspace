/**
 * One level's members as an administrator works with them: asked of the server when the level is
 * opened, and held here so a role change or a removal shows at once.
 *
 * `listMembers()` dispatches a request and returns nothing; the list arrives as a `members:loaded`
 * event. A refusal sends no such event, so a deadline turns a wait into a stated failure: an empty
 * roster after a failed load read as "No members found", which was untrue.
 *
 * Shared by the space's Members tab (MembersTab) and Settings, Members and roles (PeopleView).
 */
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { describeFailure } from '@/lib/failure-message';
import { isForDomain } from '@/lib/workspace-events/is-for-domain';
import WorkspaceService from '@/lib/workspace-service';
import { workspaceEvents, type MembersPayload } from '@/lib/workspace-events';
import { runAsyncSetup } from '@/lib/utils/async-utils';
import { armLoadingDeadline, cancelLoadingDeadline } from '@/lib/loading-flag-timeout';
import { debugLog } from '@/lib/debug-config';
import { useLevelName } from '@/hooks/use-level-name';
import type { MemberData } from '../types';
import { asMemberData } from './member-data';

export interface AdminMembers {
  members: MemberData[];
  setMembers: Dispatch<SetStateAction<MemberData[]>>;
  loading: boolean;
  /** Why the last load produced no list; null when it did. */
  loadFailure: string | null;
  reload: () => Promise<void>;
}

export function useAdminMembers(entityId: string): AdminMembers {
  const deadlineKey: string = `admin-members:${entityId}`; // per level: two open lists must not clash
  const [members, setMembers] = useState<MemberData[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const nameOfLevel: (levelId: string) => string = useLevelName();

  const reload: () => Promise<void> = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadFailure(null);
    // listMembers resolves on SEND and loading was cleared only by the success
    // event, so a refusal left the panel spinning (useMemberEventSetup has had this).
    armLoadingDeadline(deadlineKey, () => {
      setLoadFailure('The server did not send the member list.');
      setLoading(false);
    });
    try {
      await WorkspaceService.listMembers(entityId);
    } catch (error) {
      debugLog('MembersTab', 'Failed to request members:', error);
      cancelLoadingDeadline(deadlineKey);
      setLoadFailure(describeFailure(error, 'The member list could not be loaded.'));
      setLoading(false);
    }
  }, [deadlineKey, entityId]);

  useEffect(() => { runAsyncSetup(reload); }, [reload]);

  useEffect(() => {
    const handleMembersLoaded = (payload: MembersPayload): void => {
      if (!payload.members) return;
      // Someone else's level, arriving while this one is open, used to render
      // here -- and the role changes and removals would then name THIS
      // level with users taken from that list.
      if (!isForDomain(payload.domainId, entityId)) return;
      const guests: ReadonlySet<string> = new Set(payload.guests);
      setMembers(
        payload.members.map((m) => asMemberData(m, {
          accessViaName: payload.inheritedFrom?.[m.id] === undefined ? undefined : nameOfLevel(payload.inheritedFrom[m.id]),
          isGuest: guests.has(m.id),
        })),
      );
      cancelLoadingDeadline(deadlineKey);
      setLoadFailure(null);
      setLoading(false);
    };
    // Return the unsubscribe — see use-domain-members.ts for why the async
    // wrapper that used to swallow it leaked a listener per visit.
    return workspaceEvents.onMemberEvent('members:loaded', handleMembersLoaded);
  }, [deadlineKey, entityId, nameOfLevel]);

  return { members, setMembers, loading, loadFailure, reload };
}
