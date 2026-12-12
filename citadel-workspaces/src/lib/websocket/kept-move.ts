/**
 * Moving what this browser kept to the installed agent in the background, once that is the writer
 * (citadel-internal-service docs/AGENT-HANDOVER.md). One move at a time; what could not be moved
 * stays in this browser and is tried again when the page next meets the agent.
 */
export interface KeptMoveDeps<T> {
  /** What is moved, for the log: "files". */
  readonly what: string;
  /** Whether the installed agent bound now takes these: one from before it did does not. */
  readonly taken: () => boolean;
  /** Whether the installed agent is still this page's writer. */
  readonly following: () => boolean;
  /** Told when a move begins and when it is over. */
  readonly moving: (now: boolean) => void;
  readonly run: () => Promise<T>;
  readonly report: (result: T) => void;
}

/** Returns what starts a move; asked while one runs, it does nothing. */
export function keptMover<T>(deps: KeptMoveDeps<T>): () => Promise<void> {
  let moving: boolean = false;
  return async (): Promise<void> => {
    if (moving || !deps.taken() || !deps.following()) return;
    moving = true;
    deps.moving(true);
    try {
      deps.report(await deps.run());
    } catch (error: unknown) {
      console.warn(`This browser’s ${deps.what} were not moved to the Citadel Agent; they stay here until the next try.`, error);
    } finally {
      moving = false;
      deps.moving(false);
    }
  };
}

/** Says what stayed, without naming it: a name is the person's, and this is a log. */
export function reportLeft(what: string, moved: number, whys: readonly string[]): void {
  if (whys.length > 0) console.warn(`${moved} of this browser’s ${what} moved to the Citadel Agent; ${whys.length} still here.`, [...new Set(whys)]);
}
