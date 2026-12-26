/**
 * Answering an invitation, done when the server says so.
 *
 * Join and Decline are one request, `GroupRespondRequest { invitation: true }`; the agent turns
 * it into the SDK's AcceptMembership or DeclineMembership and answers with what the server did.
 * Until then the invitation stays, marked as being answered: "Joined" used to be said, and the
 * group added, for a join the server went on to refuse.
 *
 * A refusal says nothing about why, and the commonest cause is a group that no longer exists (an
 * invitation never expires, and one withdrawn while its invitee was offline is not heard of). So
 * the server is asked who owns the group: if nobody who could does, the invitation is over.
 */
import { applyGroupInvite, type GroupInvitePayload } from '@/hooks/use-group-state-invite';
import { debugLog } from '@/lib/debug-config';
import type { GroupConversation } from '@/types/group';
import { awaitGroupAnswer, type GroupAnswerWait } from './await-group-answer';
import { groupIdToKey } from './group-key';
import { inviteAnswers, setInviteAnswer, type InviteChoice } from './invite-answers';
import { settleInvite } from './group-invites';
import { withdrawInvite } from './bind-group-invites';
import { sendGroupRespond, sendPeerGroupsRequest } from './group-requests';
import { updateGroups } from './group-store';

/** Past the agent's own wait for the server (GROUP_RESPOND_WAIT, 30 s), so the agent's word comes first. */
const ANSWER_MS: number = 40_000;
const OWNERS_MS: number = 10_000;

export const INVITE_NOT_CONFIRMED: Readonly<Record<InviteChoice, string>> = {
  join: 'You have not joined: the server did not confirm it. The group\'s owner may be offline. If it still doesn\'t work, ask them to invite you again.',
  decline: 'The server did not confirm this. The invitation is still waiting for an answer.',
};

export async function answerInvite(invite: GroupInvitePayload, answer: InviteChoice): Promise<void> {
  if (inviteAnswers.get().get(invite.groupId)?.state === 'answering') return;
  setInviteAnswer(invite.groupId, { state: 'answering', answer });
  const requestId: string = crypto.randomUUID();
  const wait: GroupAnswerWait<{ requestId: string }> = awaitGroupAnswer('group:respond-succeeded', requestId, ANSWER_MS);
  try {
    await sendGroupRespond(invite.groupId, invite.inviterId, answer === 'join', requestId);
  } catch (error: unknown) {
    wait.stop();
    setInviteAnswer(invite.groupId, { state: 'failed', answer, message: error instanceof Error ? error.message : INVITE_NOT_CONFIRMED[answer] });
    return;
  }
  try {
    await wait.answered;
  } catch (error: unknown) {
    debugLog('GroupInvites', `The answer to ${invite.groupId} was not confirmed`, error);
    if (await groupIsGone(invite)) withdrawInvite(invite.groupId);
    else setInviteAnswer(invite.groupId, { state: 'failed', answer, message: INVITE_NOT_CONFIRMED[answer] });
    return;
  }
  if (answer === 'join') await applyGroupInvite(invite, updateGroups);
  // In case any path added it: a declined group is not in the list.
  else updateGroups((prev: GroupConversation[]) => (prev.some((g) => g.id === invite.groupId) ? prev.filter((g) => g.id !== invite.groupId) : prev));
  settleInvite(invite.groupId);
}

/**
 * Whether neither the person who invited nor the one who created the group owns it any more. A
 * question that goes unanswered proves nothing, and the invitation stays.
 */
async function groupIsGone(invite: GroupInvitePayload): Promise<boolean> {
  const candidates: Set<bigint> = new Set<bigint>([groupIdToKey(invite.groupId).cid, BigInt(invite.inviterId)]);
  try {
    for (const owner of candidates) {
      if ((await groupsOwnedBy(owner)).includes(invite.groupId)) return false;
    }
    return true;
  } catch (error: unknown) {
    debugLog('GroupInvites', `Could not ask who owns ${invite.groupId}`, error);
    return false;
  }
}

async function groupsOwnedBy(peer: bigint): Promise<readonly string[]> {
  const requestId: string = crypto.randomUUID();
  const wait: GroupAnswerWait<{ requestId: string; groupIds: string[] }> = awaitGroupAnswer('group:peer-list-received', requestId, OWNERS_MS);
  try {
    await sendPeerGroupsRequest(peer, requestId);
  } catch (error: unknown) {
    wait.stop();
    throw error;
  }
  return (await wait.answered).groupIds;
}
