/**
 * Whether the office page offers Edit, and what it says when it does not.
 *
 * Two defects: a member denied Edit Content got an enabled Edit after a reload
 * (the gate treated "not answered yet" as yes), and on a page with no node --
 * the workspace view before, or without, a default office -- Edit opened an
 * editor whose Save said "This page is still loading" forever, because there
 * is no page to write to.
 */
import { gateOnKnownAnswer, type ActionGate, type UsePermissionResult } from '@/hooks/use-permission-result';
import { PERMISSION_LABELS } from '@/lib/permissions-service/types';

/** Why a page with no node cannot be edited or saved. */
export function noPageReason(nodesLoading: boolean): string {
  return nodesLoading
    ? 'The workspace is still opening. Try again in a moment.'
    : "This page isn't stored anywhere, so there is nothing to save to. Open a space to edit its page.";
}

/** A known no: whose rule it is, and what to ask an admin for, by the name the role table gives it. */
export function refusedReason(roleName: string | null): string {
  const who: string = roleName === null ? 'You' : `Your role (${roleName})`;
  return `${who} can't edit this page. Ask an admin for “${PERMISSION_LABELS.EditMdx}”.`;
}

export function editGate(nodeId: string | undefined, nodesLoading: boolean, edit: UsePermissionResult, roleName: string | null): ActionGate {
  if (!nodeId) return { enabled: false, reason: noPageReason(nodesLoading) };
  const knownNo: boolean = edit.answered && !edit.allowed && !edit.loading && !edit.unanswered;
  return gateOnKnownAnswer(knownNo ? { ...edit, reason: refusedReason(roleName) } : edit);
}
