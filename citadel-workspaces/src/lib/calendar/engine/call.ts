/**
 * One glue call, typed at the engine's edge: the core's refusal is rethrown as a
 * `CalendarRefusal` with the core's code; the core trapping (a Rust panic is a wasm trap) as a
 * `CalendarPanic`, the Calendar's own fault, so one nothing caught reaches the Calendar's error
 * screen (components/office/app-zone/boundary) and no other app's; anything else as it was. A trap
 * also poisons the instance, so Reload app gets a fresh one (core-instance.ts); a call on an engine
 * made over a replaced instance is a `CalendarPanic` too, but poisons nothing.
 */
import { AppFault } from '@/lib/citadel-apps/app-fault';
import { CALENDAR_APP_ID } from '../app-id';
import { markCorePoisoned, STALE_CORE } from './core-instance';
import type { Refusal } from '../generated/Refusal';
import type { RefusalCode } from '../generated/RefusalCode';

/** A value the core refused, with the core's code for why. */
export class CalendarRefusal extends Error {
  readonly code: RefusalCode;
  readonly detail: string | null;
  constructor(refusal: Refusal) {
    super(refusal.detail === null ? refusal.code : `${refusal.code}: ${refusal.detail}`);
    this.name = 'CalendarRefusal';
    this.code = refusal.code;
    this.detail = refusal.detail;
  }
}

/** The core trapped: its state can no longer be trusted, so the Calendar stops. */
export class CalendarPanic extends AppFault {
  constructor(trap: Error) {
    super(CALENDAR_APP_ID, `the Calendar's core stopped: ${trap.message}`);
    this.name = 'CalendarPanic';
  }
}

function isRefusal(thrown: unknown): thrown is Refusal {
  if (typeof thrown !== 'object' || thrown === null) return false;
  const fields: Record<string, unknown> = thrown as Record<string, unknown>;
  return typeof fields.code === 'string' && (fields.detail === null || typeof fields.detail === 'string');
}

/** Runs one glue call; the core's refusal or trap is rethrown typed, anything else as it was. */
export function call<T>(body: () => unknown): T {
  try {
    return body() as T;
  } catch (thrown: unknown) {
    if (isRefusal(thrown)) throw new CalendarRefusal(thrown);
    if (thrown instanceof WebAssembly.RuntimeError) {
      markCorePoisoned();
      throw new CalendarPanic(thrown);
    }
    if (thrown instanceof Error && thrown.message === STALE_CORE) throw new CalendarPanic(thrown);
    throw thrown;
  }
}
