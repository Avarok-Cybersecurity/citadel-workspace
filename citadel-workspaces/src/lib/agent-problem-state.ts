/**
 * One problem reaching the agent, as the connection modal shows it: a short title, one sentence,
 * one primary action, and anything else collapsed behind a disclosure. The shape follows the
 * owner-approved connection-modal redesign (one state per problem), so each state is a value the
 * modal renders rather than a component of its own.
 *
 * Only the menu-bar recovery state is defined here; the modal's other states (not reachable, not
 * installed, outdated, permission denied) join this union when the modal lands.
 */
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';

export type AgentProblemId = 'menu-bar-recovery';

export interface AgentProblemAction {
  readonly label: string;
  /** What choosing it does, in one line, when that is not obvious from the label. */
  readonly consequence: string | null;
  readonly run: () => void;
}

export interface AgentProblemState {
  readonly id: AgentProblemId;
  readonly title: string;
  readonly sentence: string;
  readonly primary: AgentProblemAction;
  /** Behind the modal's disclosure, never beside the primary action. */
  readonly collapsed: readonly AgentProblemAction[];
}

export interface MenuBarRecoveryActions {
  /** Choose the transport again (the menu-bar link may have been opened in this tab meanwhile). */
  readonly tryAgain: () => void;
  /** The person's explicit choice: run the agent in this tab, taking the accounts over. */
  readonly useBrowser: () => void;
}

const COPY: typeof AGENT_SETUP_COPY.recoverAgent = AGENT_SETUP_COPY.recoverAgent;

/**
 * A Citadel Agent is known on this computer but none of the certificate hashes this page holds
 * reached it: the menu bar opens the site with a fresh `#wt=` link, which fixes it.
 */
export function menuBarRecoveryState(actions: MenuBarRecoveryActions): AgentProblemState {
  return {
    id: 'menu-bar-recovery',
    title: COPY.title,
    sentence: COPY.sentence,
    primary: { label: COPY.tryAgain, consequence: null, run: actions.tryAgain },
    collapsed: [{ label: COPY.useBrowser, consequence: COPY.useBrowserWhy, run: actions.useBrowser }],
  };
}
