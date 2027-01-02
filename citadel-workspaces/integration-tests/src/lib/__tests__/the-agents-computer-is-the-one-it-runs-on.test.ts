/**
 * The agent of the test stack runs in a container with a limit on its memory, and reports that
 * limit: less than the machine holds, which is what a spec beside it would read (job 164886597656,
 * 2.00 GB against the runner's 15.61 GB).
 */
import { describe, expect, it } from 'vitest';
import { memoryOfComputer } from '../agent-computer.js';

const MEMINFO: string = 'MemTotal:       16367980 kB\nMemFree:         1234567 kB\nSwapTotal:       4194300 kB\n';

describe('how much memory the computer an agent runs on has', () => {
  it('is what its container may use, when that is less than the machine holds', () => {
    expect(memoryOfComputer(`${MEMINFO}2147483648\n`)).toBe(2147483648);
  });

  it('is what the machine holds, when the container has no limit or a larger one', () => {
    expect(memoryOfComputer(`${MEMINFO}max\n`)).toBe(16367980 * 1024);
    expect(memoryOfComputer(`${MEMINFO}99999999999999\n`)).toBe(16367980 * 1024);
  });

  it('is refused, not guessed, when either is not said', () => {
    expect(() => memoryOfComputer('2147483648\n')).toThrow(/MemTotal/);
    expect(() => memoryOfComputer(MEMINFO)).toThrow(/limit/);
  });
});
