/**
 * Whether the page says "Your Citadel agent isn't running. You're using Citadel in this browser."
 * Pure; components/agent-setup/AgentInBrowserNotice.tsx reads the inputs in every tab.
 *
 * Only on a computer running the in-page agent where an installed agent has answered in this
 * browser before: someone who never installed one is not told about a program they never had
 * (the download chip speaks to them), and a phone has none to start.
 */
import type { AgentMode } from './agent-mode';

export interface InBrowserNoticeInputs {
  readonly computer: boolean;
  readonly mode: AgentMode;
  /** An installed agent answered a dial from this browser before (loopback-wt/idb-hash-store.ts). */
  readonly installedKnownHere: boolean;
  /** Put away for this time in the browser. */
  readonly hidden: boolean;
}

export function showsInBrowserNotice(i: InBrowserNoticeInputs): boolean {
  return i.computer && i.mode === 'worker' && i.installedKnownHere && !i.hidden;
}
