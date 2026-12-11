/**
 * Moving the reader's read cursor in a node channel: as far as the newest message held, never
 * more than once per `READ_CURSOR_GAP_MS`, and only when the reader sends receipts.
 *
 * Reading fires on every arrival and every catch-up, and the server keeps a cursor at most once a
 * second, refusing faster writes with an `Error` that a concurrent send would take as its own
 * answer (group-chat-signals). So moves inside the gap are folded into one trailing write of the
 * newest target. A cursor the server already holds is not written again, so opening a channel
 * you have read costs nothing. A refused write is reported and forgotten: the next read retries.
 */
import type { Clock } from '@/lib/host-ports/clock';

export const READ_CURSOR_GAP_MS: number = 2_000;

export interface ReadCursorParams {
  readonly clock: Clock;
  /** The newest stored message this tab holds, or null when it holds none. */
  readonly newest: () => string | null;
  /** Where the server holds the reader's cursor, or null when it holds none. */
  readonly held: () => string | null;
  /** Whether the reader sends read receipts (the privacy setting). */
  readonly sendsReceipts: () => boolean;
  /** The least time between two writes, asked at each write: a peer group widens it while members are away. */
  readonly gapMs: () => number;
  readonly write: (uptoMessageId: string) => Promise<void>;
  readonly report: (error: unknown) => void;
}

export interface ReadCursor {
  /** The reader has seen everything held. */
  read(): void;
}

export interface WithdrawingParams {
  /** The paced cursor that reports reading while receipts are on. */
  readonly paced: ReadCursor;
  readonly sendsReceipts: () => boolean;
  /** Whether the others still hold a position of the reader's. */
  readonly holdsOne: () => boolean;
  readonly withdraw: () => Promise<void>;
  readonly report: (error: unknown) => void;
}

/**
 * A reader who turned read receipts off after giving a position takes it back, once: otherwise
 * the position they gave stays where they left it, and the others keep seeing how far they read.
 */
export function withdrawingCursor({ paced, sendsReceipts, holdsOne, withdraw, report }: WithdrawingParams): ReadCursor {
  let withdrawing: boolean = false;
  return {
    read: (): void => {
      if (sendsReceipts()) { paced.read(); return; }
      if (withdrawing || !holdsOne()) return;
      withdrawing = true;
      withdraw().catch(report).finally((): void => { withdrawing = false; });
    },
  };
}

export function readCursor({ clock, newest, held, sendsReceipts, gapMs, write, report }: ReadCursorParams): ReadCursor {
  let lastWrite: number = Number.NEGATIVE_INFINITY;
  let written: string | null = null;
  let trailing: (() => void) | null = null;
  let inFlight: boolean = false;

  const flush = (): void => {
    trailing = null;
    const target: string | null = newest();
    if (target === null || target === written || target === held() || !sendsReceipts()) return;
    const gap: number = gapMs();
    if (inFlight || clock.now() - lastWrite < gap) {
      // A slow write is waited out a whole gap at a time, never polled.
      const wait: number = inFlight ? gap : lastWrite + gap - clock.now();
      trailing = clock.after(wait, flush);
      return;
    }
    inFlight = true;
    lastWrite = clock.now();
    written = target;
    write(target)
      .catch((error: unknown): void => { written = null; report(error); })
      .finally((): void => { inFlight = false; });
  };

  return {
    read: (): void => { if (trailing === null) flush(); },
  };
}
