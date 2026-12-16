import { BRAND_NAME } from '@/components/brand/artwork/brand-rules.generated';

export interface DocumentTitleInput {
  /** The bell's unread count for this tab's session (bellUnreadCount). */
  count: number;
  /** This tab's workspace name; undefined or blank while none is loaded. */
  workspaceName: string | undefined;
}

/**
 * The tab title inside a workspace: "(N) <Workspace>", the way a mail or chat tab reads, so a
 * background tab says which workspace it is and whether anything waits there. The count is the
 * bell's number as the bell writes it (uncapped); it is left out at zero.
 */
export function formatDocumentTitle({ count, workspaceName }: DocumentTitleInput): string {
  const name: string = workspaceName?.trim() || BRAND_NAME;
  return count > 0 ? `(${count}) ${name}` : name;
}
