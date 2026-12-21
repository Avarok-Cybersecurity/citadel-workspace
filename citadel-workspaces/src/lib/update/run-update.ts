/**
 * One press, one update (docs/plans/updater/DEEP-DIVE.md): the agent first, when it has a newer
 * version ready, then the page's newer build, then one reload. Over ports, so the agent, the
 * service worker and the clock are injected (start-update.ts has the live ones).
 *
 * The agent goes first because the page that follows it is built for it: the reload lands a page
 * and an agent of the same release. The accounts come back by themselves: the browser hands its
 * mirrored sessions to the agent that returns (mobile-onboarding), on this page or the next.
 *
 * A press while one is under way joins it. A failure stops where it is and says why; pressing
 * again goes on from what is still to do, which the caller reads afresh into `plan`.
 */
import type { UpdateEvent, UpdateProgress } from '@/lib/pwa/update-progress';

export interface UpdatePlan {
  /** A newer page build is there to load. */
  readonly page: boolean;
  /** The agent has this version ready to install itself; null when it has none. */
  readonly agent: { readonly version: string; readonly from: string } | null;
}

export type AgentInstalled = { readonly ok: true } | { readonly ok: false; readonly message: string };

export interface UpdatePorts {
  readonly progress: () => UpdateProgress;
  readonly tell: (event: UpdateEvent) => void;
  /** Ask the agent to install `version` and resolve once it is back as that version, or why not. */
  readonly installAgent: (version: string, from: string) => Promise<AgentInstalled>;
  /** Load the newer page build: activates its worker, keeps drafts, reloads (or tells `failed`). */
  readonly takePage: () => void;
  /** Runs `run` after `ms`. */
  readonly after: (ms: number, run: () => void) => void;
  /** How long "Citadel Agent X is installed" stays when no reload follows. */
  readonly doneForMs: number;
}

export type UpdateStarted = 'started' | 'joined' | 'nothing-to-do';

export function runUpdate(plan: UpdatePlan, ports: UpdatePorts): UpdateStarted {
  if (ports.progress().kind === 'running') return 'joined';
  if (!plan.page && plan.agent === null) return 'nothing-to-do';
  ports.tell({ kind: 'pressed' });
  const agent: UpdatePlan['agent'] = plan.agent;
  if (agent === null) {
    ports.takePage();
    return 'started';
  }
  ports.tell({ kind: 'agent', version: agent.version, pageToo: plan.page });
  void ports.installAgent(agent.version, agent.from).then(
    (installed: AgentInstalled): void => {
      if (!installed.ok) {
        ports.tell({ kind: 'failed', why: installed.message });
        return;
      }
      ports.tell({ kind: 'agent-installed' });
      if (plan.page) ports.takePage();
      else ports.after(ports.doneForMs, (): void => { if (ports.progress().kind === 'done') ports.tell({ kind: 'reset' }); });
    },
    (error: unknown): void => ports.tell({ kind: 'failed', why: error instanceof Error ? error.message : String(error) }),
  );
  return 'started';
}
