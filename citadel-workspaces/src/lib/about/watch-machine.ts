/**
 * Asks for this computer's figures while the page shows them, and only then: one question at a
 * time, the next a second after the last answer, none while hidden. The agent is asked nothing
 * it did not say it answers (its greeting's `machine_stats`).
 */
import type { MachineStatsResponse } from 'citadel-internal-service-wasm-client';
import { AgentNotConnectedError } from '@/lib/agent-conversations/agent-not-connected';
import type { BooleanSignal } from '@/lib/browser-signals';
import { withReading, type MachineView, type Missing } from './figures';

export const ASK_EVERY_MS: number = 1000;
export const ASK_AGAIN_MS: number = 5000;

export interface MachinePorts {
  /** Whether the agent said it reads the computer; rejects while there is none to say. */
  readonly reads: () => Promise<boolean>;
  readonly ask: () => Promise<MachineStatsResponse>;
  /** Runs `run` after each new connection to an agent, which may be another one; returns the stop. */
  readonly onConnected: (run: () => void) => () => void;
  /** Runs `run` once, `ms` from now; returns the cancel. */
  readonly after: (ms: number, run: () => void) => () => void;
}

export type MachineAnswer = { readonly kind: 'live'; readonly answer: MachineStatsResponse } | { readonly kind: 'missing'; readonly why: Missing };
export type MachineNow = { readonly kind: 'asking' } | MachineAnswer;
/** One question to the agent: its figures, or why there are none. */
export async function askMachine(ports: Pick<MachinePorts, 'reads' | 'ask'>): Promise<MachineAnswer> {
  try {
    return (await ports.reads()) ? { kind: 'live', answer: await ports.ask() } : { kind: 'missing', why: 'older' };
  } catch (error: unknown) {
    return { kind: 'missing', why: error instanceof AgentNotConnectedError ? 'not-connected' : 'silent' };
  }
}

export function watchMachine(ports: MachinePorts, shown: BooleanSignal, say: (view: MachineView) => void): () => void {
  let live: boolean = true;
  let asking: boolean = false;
  /** Asked to look while a question was out: its answer may be another agent's. */
  let again: boolean = false;
  let history: readonly number[] = [];
  let cancel: (() => void) | null = null;

  const once = async (): Promise<{ readonly view: MachineView; readonly next: number | null }> => {
    const now: MachineAnswer = await askMachine(ports);
    history = now.kind === 'live' ? withReading(history, now.answer) : now.why === 'older' ? history : [];
    return now.kind === 'live' ? { view: { ...now, history }, next: ASK_EVERY_MS } : { view: now, next: now.why === 'older' ? null : ASK_AGAIN_MS };
  };
  const rest = (): void => { cancel?.(); cancel = null; };
  const look = (): void => {
    rest();
    if (asking) again = true;
    if (!live || asking || !shown.read()) return;
    asking = true;
    void once().then(({ view, next }): void => {
      asking = false;
      if (!live) return;
      say(view);
      if (again) { again = false; look(); return; }
      if (next !== null && shown.read()) cancel = ports.after(next, look);
    });
  };
  const offShown: () => void = shown.subscribe((): void => { if (shown.read()) look(); else rest(); });
  const offConnected: () => void = ports.onConnected(look);
  look();
  return (): void => { live = false; rest(); offShown(); offConnected(); };
}
