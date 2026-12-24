import { describe, it, expect } from 'vitest';
import {
  MAX_PERMISSION_ATTEMPTS,
  PERMISSION_PATIENT_DELAYS_MS,
  PERMISSION_RETRY_DELAYS_MS,
  nextRetryDelayMs,
  quickAttemptsSpent,
} from '../permission-retry';

describe('the permission fetch schedule', () => {
  it('tries immediately the first time', () => {
    expect(nextRetryDelayMs(0)).toBe(0);
  });

  it('backs off between retries rather than hammering', () => {
    expect(nextRetryDelayMs(1)).toBe(400);
    expect(nextRetryDelayMs(2)).toBe(1_200);
    expect(nextRetryDelayMs(3)).toBe(3_000);
    // Strictly increasing, so a slow start-up is waited out rather than
    // spending the whole budget in the first second.
    const delays: readonly number[] = PERMISSION_RETRY_DELAYS_MS;
    for (let i: number = 1; i < delays.length; i += 1) expect(delays[i]).toBeGreaterThan(delays[i - 1]);
  });

  it('never gives up, but slows to once a minute after the quick attempts', () => {
    // It used to return null here, and a budget spent while the window had lost its place in
    // the account left the admin's top-bar mark off for the life of the page (CI, PR #548).
    expect(nextRetryDelayMs(MAX_PERMISSION_ATTEMPTS)).toBe(PERMISSION_PATIENT_DELAYS_MS[0]);
    const last: number = PERMISSION_PATIENT_DELAYS_MS[PERMISSION_PATIENT_DELAYS_MS.length - 1];
    expect(last).toBe(60_000);
    expect(nextRetryDelayMs(MAX_PERMISSION_ATTEMPTS + 50)).toBe(last);
    for (let n: number = MAX_PERMISSION_ATTEMPTS; n < MAX_PERMISSION_ATTEMPTS + 10; n += 1) {
      expect(nextRetryDelayMs(n)).toBeGreaterThanOrEqual(PERMISSION_RETRY_DELAYS_MS[PERMISSION_RETRY_DELAYS_MS.length - 1]);
    }
  });

  it('counts the quick attempts as spent after the last of them', () => {
    expect(quickAttemptsSpent(MAX_PERMISSION_ATTEMPTS - 1)).toBe(false);
    expect(quickAttemptsSpent(MAX_PERMISSION_ATTEMPTS)).toBe(true);
  });

  it('spends its whole budget inside five seconds', () => {
    // The control this gates is the Edit button. A budget measured in minutes
    // would be the same defect wearing a retry loop.
    const total: number = PERMISSION_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);
    expect(total).toBeLessThanOrEqual(5_000);
  });
});
