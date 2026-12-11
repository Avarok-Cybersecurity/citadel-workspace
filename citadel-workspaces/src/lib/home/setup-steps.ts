/**
 * A new workspace's setup list on Home: each step is in the state the workspace is really in, and
 * only the steps this person can do are listed. Someone who can do none of them sees no list, and
 * so does everyone once nothing is left.
 *
 * It is for a workspace that is really new: no space yet, or nobody in it but the reader. A
 * workspace in use is never asked to finish it (one that never rewrote its home page was, every
 * day). A person can also hide it for good (setup-hidden.ts).
 */
import { withArticle } from '@/lib/level-text';

export type SetupStepId = 'name' | 'space' | 'invite' | 'home';

export interface SetupStep {
  readonly id: SetupStepId;
  readonly title: string;
  readonly detail: string;
  /** What pressing it does, for the step to do next: "Create a space". */
  readonly action: string;
  readonly done: boolean;
}

export interface SetupFacts {
  readonly workspaceName: string;
  /** Spaces directly under the workspace. */
  readonly spaces: number;
  /** Everyone on the workspace's roster, this person included. */
  readonly members: number;
  /** Whether `members` was read. An unread roster is not a workspace of one. */
  readonly rosterKnown: boolean;
  /** Whether the workspace's page is stored with words of its own. */
  readonly homeWritten: boolean;
  /** What the top level is called, as it reads mid-sentence: "space", or an administrator's word. */
  readonly levelName: string;
  readonly can: { readonly createSpace: boolean; readonly invite: boolean; readonly writeHome: boolean };
}

/** No space yet, or just the one person. */
export function isNewWorkspace(facts: Pick<SetupFacts, 'spaces' | 'members' | 'rosterKnown'>): boolean {
  return facts.spaces === 0 || (facts.rosterKnown && facts.members <= 1);
}

export function setupSteps(facts: SetupFacts): SetupStep[] {
  const { can, levelName } = facts;
  if (!isNewWorkspace(facts)) return [];
  const todo: SetupStep[] = [
    ...(can.createSpace ? [{ id: 'space' as const, title: `Create your first ${levelName}`, detail: `${withArticle(levelName).replace(/^a/, 'A')} has a page, a chat and a calendar. Start with one team or one project.`, action: `Create ${withArticle(levelName)}`, done: facts.spaces > 0 }] : []),
    ...(can.invite ? [{ id: 'invite' as const, title: 'Invite people', detail: 'Send a link, or add them by name. You choose their role.', action: 'Invite people', done: facts.members > 1 }] : []),
    ...(can.writeHome ? [{ id: 'home' as const, title: 'Write the home page', detail: 'What this workspace is for, in a few lines. Everyone sees it here.', action: 'Write the page', done: facts.homeWritten }] : []),
  ];
  if (todo.every((step: SetupStep): boolean => step.done)) return [];
  return [{ id: 'name', title: 'Name the workspace', detail: facts.workspaceName, action: '', done: true }, ...todo];
}

export function setupProgress(steps: readonly SetupStep[]): { done: number; of: number } {
  return { done: steps.filter((step: SetupStep): boolean => step.done).length, of: steps.length };
}
