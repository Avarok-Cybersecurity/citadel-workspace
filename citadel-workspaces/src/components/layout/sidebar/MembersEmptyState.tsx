import { Button } from '@/components/ui/button';
import { SidebarMenuItem } from '@/components/ui/sidebar';

/**
 * What the member list says when it has nobody to show.
 *
 * Two different situations, and they were rendered as one. An empty list drew
 * "Nobody else is here yet. Invite someone…" — a
 * claim about the workspace — and a member load that FAILED left the list empty
 * too, so a request that never arrived was reported as a fact about who is in
 * the room.
 *
 * `use-domain-members` already carries the distinction: its timeout note frames
 * the choice as an indefinite spinner versus that empty state, and there is a
 * third answer, which is to say what happened.
 */
/**
 * `domainId` is stamped on the rendered element as `data-domain-id`. It says
 * WHOSE list is empty. member-list-loading.spec.ts sees this state appear
 * while the URL already names another node, and the question it cannot answer
 * without this is whether the empty list belonged to that node (a real false
 * "empty") or to the node being navigated away from (a stale frame).
 */
export function MembersEmptyState({ unavailable, domainId, onRetry }: { unavailable: boolean; domainId: string; onRetry: () => void }): JSX.Element {
  if (unavailable) {
    return (
      <SidebarMenuItem className="flex flex-col items-start gap-[6px] px-[10px] py-[6px] text-sm text-muted-foreground" data-testid="members-unavailable" data-domain-id={domainId}>
        <span>The members list did not load.</span>
        <Button variant="outline" size="sm" onClick={onRetry} data-testid="members-retry">Try again</Button>
      </SidebarMenuItem>
    );
  }
  return (
    <SidebarMenuItem className="px-[10px] py-[6px] text-sm text-muted-foreground" data-testid="members-empty" data-domain-id={domainId}>
      Nobody else is here yet. Invite someone with the button beside Members.
    </SidebarMenuItem>
  );
}
