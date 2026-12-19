import { describe, it, expect } from 'vitest';
import { RESTORE_LINE_SAMPLES, isRestoreLine } from '../session-restore-diagnostics.js';

describe('the session-restore diagnostic filter', () => {
  it("keeps the agent's own restore lines", () => {
    for (const line of RESTORE_LINE_SAMPLES) expect(isRestoreLine(line), line).toBe(true);
  });

  it('keeps a resume result in any case', () => {
    expect(isRestoreLine('INFO citadel: [Resume] 42: the resume credential has expired; the next drop ends in a sign-in')).toBe(true);
  });

  it('still filters something out, so it is a filter and not a passthrough', () => {
    expect(isRestoreLine('[calendar] reminders could not be handled PortRefused: KvList was refused')).toBe(false);
    expect(isRestoreLine('You have Reduced Motion enabled on your device.')).toBe(false);
  });
});
