/** `random` and `clock`: what the worker answers itself, from the sources its entry hands it. */
import { describe, expect, it } from 'vitest';
import { RANDOM_MAX_BYTES } from '../../sdk/generated/AbiConstants';
import { systemPort, type SystemSources } from '../system-port';

/** An hour ahead of UTC, as in Berlin in winter. */
const at: Date = new Date(1_798_000_000_123);
at.getTimezoneOffset = (): number => -60;

const sources: SystemSources = { random: (len: number): Uint8Array => new Uint8Array(len).fill(7), now: (): Date => at };

describe('the system port', () => {
  it('hands over as many random bytes as asked for', () => {
    expect(systemPort(sources).RandomBytes({ len: 3 })).toEqual({ ok: { bytes: Uint8Array.of(7, 7, 7) } });
  });

  it('refuses none, and more than the ABI allows in one call (control: exactly the limit is given)', () => {
    expect(systemPort(sources).RandomBytes({ len: 0 })).toEqual({ refused: { limit: 'random_bytes' } });
    expect(systemPort(sources).RandomBytes({ len: RANDOM_MAX_BYTES + 1 })).toEqual({ refused: { limit: 'random_bytes' } });
    expect(systemPort(sources).RandomBytes({ len: RANDOM_MAX_BYTES })).toHaveProperty('ok');
  });

  it('tells the time since 1970, and how far ahead of UTC the computer is', () => {
    expect(systemPort(sources).ClockNow({})).toEqual({ ok: { unix_ms: 1_798_000_000_123n, offset_min: 60 } });
  });
});
