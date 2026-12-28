/**
 * `system` (`random`, `clock`): answered in the worker, from the sources its entry captured before
 * the scrub (app-host.worker.ts). A guest has neither of its own: no import but the ABI's reaches it.
 */
import { LIMIT_RANDOM_BYTES, RANDOM_MAX_BYTES } from '../sdk/generated/AbiConstants';
import type { SystemPort } from './ports';

export interface SystemSources {
  /** `len` bytes from the platform's cryptographic generator. */
  readonly random: (len: number) => Uint8Array;
  readonly now: () => Date;
}

export function systemPort(sources: SystemSources): SystemPort {
  return {
    RandomBytes: ({ len }) => (len === 0 || len > RANDOM_MAX_BYTES ? { refused: { limit: LIMIT_RANDOM_BYTES } } : { ok: { bytes: sources.random(len) } }),
    ClockNow: (): ReturnType<SystemPort['ClockNow']> => {
      const now: Date = sources.now();
      return { ok: { unix_ms: BigInt(now.getTime()), offset_min: -now.getTimezoneOffset() } };
    },
  };
}
