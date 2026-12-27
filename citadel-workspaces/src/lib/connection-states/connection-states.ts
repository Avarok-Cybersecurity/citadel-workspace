/**
 * Every state the agent-connection dialog can be in, one entry each: when it applies, and what it
 * says and offers, as data (owner-approved redesign, 2026-12-13; artifact Qiu4rF8H1pW1bEPwz59rEr).
 *
 * One title, one sentence, one primary action per state; the rest is collapsed. The FIRST entry
 * whose `applies` holds is the state, so the order is the priority. A new state is one entry here
 * (and, if it needs one, one field on ProblemSignals); the dialog renders any entry unchanged.
 */
import type { InstallerFamily } from '@/lib/agent-download';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import type { LoopbackAccess } from '@/lib/loopback-permission';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import type { AgentSeen } from './agent-seen';
import type { AgentOutdated } from './outdated';
import type { BrowserKex } from './browser-kex';
import { NOT_REACHABLE_SENTENCE, NOT_REACHABLE_TITLE, REFUSED_SENTENCE, REFUSED_TITLE } from './agent-pill';

/** What the page knows when the dialog opens. */
export interface ProblemSignals {
  transport: AgentMode;
  loopback: LoopbackAccess;
  seen: AgentSeen;
  /** This device's one-click installer; undefined on a phone or an unrecognised device. */
  installer: InstallerFamily | undefined;
  outdated: AgentOutdated | null;
  /** A known installed agent did not answer, and the page does not go on by itself (installed-agent-recovery.ts). */
  recovery: RecoveryState;
  /** The raw failure, for Technical details, with when it happened. */
  failure: { readonly message: string; readonly at: string } | null;
  /** Whether this browser agreed a post-quantum key exchange with Cloudflare (browser-kex.ts). */
  browserKex: BrowserKex;
}

export type ConnectionTone = 'neutral' | 'accent' | 'warning';
export type ConnectionIcon = 'unplug' | 'download' | 'update' | 'shield' | 'restart' | 'computer';

export type ConnectionAction =
  /** Attempts run silently; while one is in flight the button says `busyLabel`, disabled. */
  | { readonly kind: 'retry'; readonly label: string; readonly busyLabel: string }
  | { readonly kind: 'reload'; readonly label: string }
  /** The detected OS's installer; its label is the family's. */
  | { readonly kind: 'download' }
  /** "Update and restart" where the agent can install it itself, else "Download {required}". */
  | { readonly kind: 'update'; readonly selfLabel: string; readonly downloadLabel: (required: string) => string }
  | { readonly kind: 'copy-link'; readonly label: string; readonly doneLabel: string };

/**
 * An action that is the person's choice and never the primary one, behind its own disclosure with
 * what it does said under it: running Citadel in this tab instead of the installed agent.
 */
export interface CollapsedAction {
  readonly kind: 'use-browser';
  readonly disclosure: string;
  /** What to do before choosing it, said above the button. */
  readonly first?: string;
  readonly label: string;
  readonly consequence: string;
}

/** What the advanced section holds besides today's contents: the installers for a reinstall, or none. */
export type AdvancedSetup = 'none' | 'reinstall' | 'other-installers';

export interface ConnectionStateEntry {
  readonly kind: string;
  readonly applies: (s: ProblemSignals) => boolean;
  readonly icon: ConnectionIcon;
  readonly tone: ConnectionTone;
  readonly title: string;
  readonly sentence: (s: ProblemSignals) => string;
  /** A settings path shown as a chip under the sentence. */
  readonly path: readonly string[] | null;
  readonly primary: ConnectionAction;
  readonly details: (s: ProblemSignals) => string | null;
  /** The install steps for the detected OS, behind their own disclosure. */
  readonly howToInstall: boolean;
  readonly advanced: AdvancedSetup;
  /** Absent on most states: only a choice with a cost to say goes here. */
  readonly collapsed?: CollapsedAction;
  /** Where to turn when what the sentence says does not help: the reporter, in plain sight. */
  readonly askForHelp?: true;
}


const sentenceOf = (text: string): string => {
  const trimmed: string = text.trimEnd();
  return trimmed.endsWith('.') ? trimmed : `${trimmed}.`;
};

const failureDetails = (s: ProblemSignals): string | null =>
  s.failure === null ? null : `${sentenceOf(s.failure.message)} Last tried ${s.failure.at}.`;

const RECOVER: typeof AGENT_SETUP_COPY.recoverAgent = AGENT_SETUP_COPY.recoverAgent;
const BROWSER: typeof AGENT_SETUP_COPY.browserTooOld = AGENT_SETUP_COPY.browserTooOld;

/** The agent is not running, or does not answer: the person starts it, and the page keeps trying. */
const NOT_REACHABLE = {
  icon: 'unplug', tone: 'neutral', title: NOT_REACHABLE_TITLE, sentence: (): string => NOT_REACHABLE_SENTENCE, path: null,
  primary: { kind: 'retry', label: 'Try again', busyLabel: 'Reconnecting…' },
  details: failureDetails, howToInstall: false, advanced: 'reinstall',
} as const satisfies Omit<ConnectionStateEntry, 'kind' | 'applies'>;

const USE_BROWSER: CollapsedAction = { kind: 'use-browser', disclosure: RECOVER.otherOptions, label: RECOVER.useBrowser, consequence: RECOVER.useBrowserWhy };

/**
 * Running Citadel in this browser beside an agent that turned it away and may still hold the same
 * accounts. Offered here only: `undefined` withdraws the choice.
 */
const BESIDE_A_REFUSING_AGENT: CollapsedAction | undefined = { ...USE_BROWSER, first: RECOVER.quitTheAgentFirst };

const outdatedOf = (s: ProblemSignals): Extract<AgentOutdated, { kind: 'agent-behind' }> | null =>
  s.outdated?.kind === 'agent-behind' ? s.outdated : null;

export const CONNECTION_STATES = [
  {
    kind: 'permission-denied', applies: (s: ProblemSignals): boolean => s.loopback === 'denied', icon: 'shield', tone: 'warning',
    title: 'Allow access to Citadel Agent', sentence: (): string => 'Chrome is blocking this site from apps on this device.',
    path: ['Site settings', 'Local network access', 'Allow'],
    primary: { kind: 'reload', label: 'Reload page' },
    details: (): string | null => 'loopback-network: denied', howToInstall: false, advanced: 'none',
  },
  {
    kind: 'in-page-stopped', applies: (s: ProblemSignals): boolean => s.transport === 'worker', icon: 'restart', tone: 'neutral',
    title: 'Citadel stopped in this tab', sentence: (): string => 'Reload the page to start it again.', path: null,
    primary: { kind: 'reload', label: 'Reload' },
    details: (): string | null => 'The in-page agent’s worker exited and did not restart.', howToInstall: false, advanced: 'none',
  },
  {
    // The installed agent's loopback admits post-quantum key exchange alone: a browser without it
    // never reaches the agent, however often it retries. The in-page agent needs no loopback.
    kind: 'browser-too-old', applies: (s: ProblemSignals): boolean => s.browserKex === 'classical', icon: 'update', tone: 'warning',
    title: BROWSER.title, sentence: (): string => BROWSER.sentence, path: null,
    primary: { kind: 'reload', label: BROWSER.reload },
    details: (): string | null => BROWSER.details, howToInstall: false, advanced: 'none',
    collapsed: USE_BROWSER,
  },
  {
    // A known installed agent whose certificate this browser no longer holds (loopback WebTransport):
    // the menu bar opens the site with a fresh link. Running in this tab instead is a choice, not the fix.
    kind: 'menu-bar-recovery', applies: (s: ProblemSignals): boolean => s.recovery === 'needed', icon: 'computer', tone: 'accent',
    title: RECOVER.title, sentence: (): string => RECOVER.sentence, path: null,
    primary: { kind: 'retry', label: RECOVER.tryAgain, busyLabel: RECOVER.trying },
    // The record that an agent answered here outlives the agent: an uninstalled or broken one still
    // reads as known, so its installer stays one step away, behind Advanced.
    details: failureDetails, howToInstall: false, advanced: 'reinstall',
    collapsed: USE_BROWSER,
  },
  {
    // The agent runs and turned this page away: installing one is no way on, so none is offered.
    kind: 'agent-refused', applies: (s: ProblemSignals): boolean => s.recovery === 'refused', icon: 'computer', tone: 'neutral',
    title: REFUSED_TITLE, sentence: (): string => REFUSED_SENTENCE, path: null,
    primary: { kind: 'retry', label: RECOVER.tryAgain, busyLabel: RECOVER.trying },
    details: failureDetails, howToInstall: false, advanced: 'none',
    collapsed: BESIDE_A_REFUSING_AGENT, askForHelp: true,
  },
  {
    // The same, with this browser's copy too old to go on from unasked (given-copy.ts): the person may.
    kind: 'agent-away', applies: (s: ProblemSignals): boolean => s.recovery === 'waiting', ...NOT_REACHABLE, collapsed: USE_BROWSER,
  },
  {
    kind: 'page-behind', applies: (s: ProblemSignals): boolean => s.outdated?.kind === 'page-behind', icon: 'update', tone: 'accent',
    title: 'Reload Citadel', sentence: (): string => 'Citadel Agent was updated; reload to match it.', path: null,
    primary: { kind: 'reload', label: 'Reload' }, details: (): string | null => null, howToInstall: false, advanced: 'none',
  },
  {
    kind: 'outdated', applies: (s: ProblemSignals): boolean => outdatedOf(s) !== null, icon: 'update', tone: 'accent',
    title: 'Update Citadel Agent',
    sentence: (s: ProblemSignals): string => `This page needs version ${outdatedOf(s)?.required ?? ''}, and updating signs you out on this computer.`,
    path: null,
    primary: { kind: 'update', selfLabel: 'Update and restart', downloadLabel: (required: string): string => `Download ${required}` },
    details: (s: ProblemSignals): string | null => {
      const o: ReturnType<typeof outdatedOf> = outdatedOf(s);
      if (o === null) return null;
      const types: string = o.types === null ? '' : ` · types ${o.types.agent} ≠ ${o.types.page}`;
      return `Citadel Agent ${o.installed} · this page expects ${o.required}${types}`;
    },
    howToInstall: false, advanced: 'none',
  },
  {
    kind: 'no-agent-device', applies: (s: ProblemSignals): boolean => s.installer === undefined && s.seen !== 'seen', icon: 'computer', tone: 'neutral',
    title: AGENT_SETUP_COPY.modal.phone.title, sentence: (): string => AGENT_SETUP_COPY.modal.phone.sentence, path: null,
    primary: { kind: 'copy-link', label: AGENT_SETUP_COPY.modal.phone.copyLink, doneLabel: AGENT_SETUP_COPY.phonePage.copied },
    details: (): string | null => null, howToInstall: false, advanced: 'none',
  },
  {
    kind: 'not-installed', applies: (s: ProblemSignals): boolean => s.seen === 'never', icon: 'download', tone: 'neutral',
    title: AGENT_SETUP_COPY.modal.title, sentence: (): string => AGENT_SETUP_COPY.modal.sentence, path: null,
    primary: { kind: 'download' }, details: (): string | null => null, howToInstall: true, advanced: 'other-installers',
  },
  { kind: 'not-reachable', applies: (): boolean => true, ...NOT_REACHABLE },
] as const satisfies readonly ConnectionStateEntry[];

export type ConnectionProblemKind = (typeof CONNECTION_STATES)[number]['kind'];

/** The state for these signals: the first entry that applies (the last always does). */
export function resolveConnectionState(signals: ProblemSignals): ConnectionStateEntry {
  const entry: ConnectionStateEntry | undefined = CONNECTION_STATES.find((e: ConnectionStateEntry) => e.applies(signals));
  if (entry === undefined) throw new Error('no connection state applies, and the last one always should');
  return entry;
}
