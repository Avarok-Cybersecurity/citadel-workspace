/**
 * The title of a group message's notification: who wrote it, and where ("Ana in Design"), as a
 * direct message's says who it is from. A group the store does not name (an office channel) gives
 * the sender alone; a sender nobody can name gives the place, else the generic line. Pure.
 */
export const UNNAMED_GROUP_MESSAGE: string = 'New group message';

const named = (text: string | undefined): string | null => {
  const trimmed: string = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

export function groupNoticeTitle(senderName: string | undefined, groupName: string | undefined): string {
  const sender: string | null = named(senderName);
  const group: string | null = named(groupName);
  if (sender !== null) return group === null ? sender : `${sender} in ${group}`;
  return group === null ? UNNAMED_GROUP_MESSAGE : `New message in ${group}`;
}
