/**
 * Whether the office page offers Edit, and what it says when it does not.
 *
 * Two defects: a member denied Edit Content got an enabled Edit after a reload
 * (the gate treated "not answered yet" as yes), and on a page with nowhere to
 * be saved Edit opened an editor whose Save said "This page is still loading"
 * forever. Where a page is saved, or why it is not, is page-target.ts.
 */
import { gateOnKnownAnswer, type ActionGate, type UsePermissionResult } from '@/hooks/use-permission-result';
import { PERMISSION_LABELS } from '@/lib/permissions-service/types';
import type { PageTarget } from './page-target';

/** A known no: whose rule it is, and what to ask an admin for, by the name the role table gives it. */
export function refusedReason(roleName: string | null): string {
  const who: string = roleName === null ? 'You' : `Your role (${roleName})`;
  return `${who} can't edit this page. Ask an admin for “${PERMISSION_LABELS.EditMdx}”.`;
}

export function editGate(target: PageTarget, edit: UsePermissionResult, roleName: string | null): ActionGate {
  if (target.kind === 'none') return { enabled: false, reason: target.reason };
  const knownNo: boolean = edit.answered && !edit.allowed && !edit.loading && !edit.unanswered;
  return gateOnKnownAnswer(knownNo ? { ...edit, reason: refusedReason(roleName) } : edit);
}
