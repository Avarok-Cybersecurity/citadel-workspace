import { describe, expect, it } from 'vitest';
import type { MachineStatsResponse } from 'citadel-internal-service-wasm-client';
import { asTyped } from '../machine-ask';

/** What crosses the wire for "not yet" and "not known": the generated types say `null` where this comes. */
const NOT_THERE: null = undefined as unknown as null;

describe('an answer about a computer', () => {
  it('has null for each thing the agent has not got, and keeps the rest', () => {
    const answer: MachineStatsResponse = {
      cid: 0n, request_id: 'r', agent: { version: NOT_THERE, uptime_s: 1n, memory_bytes: NOT_THERE, cpu_percent: NOT_THERE },
      machine: { cpu: NOT_THERE, cores: 2, memory_used_bytes: 1n, memory_total_bytes: 2n, system: 'macOS', system_version: NOT_THERE, architecture: 'aarch64' },
    };
    expect(asTyped(answer)).toStrictEqual({
      cid: 0n, request_id: 'r', agent: { version: null, uptime_s: 1n, memory_bytes: null, cpu_percent: null },
      machine: { cpu: null, cores: 2, memory_used_bytes: 1n, memory_total_bytes: 2n, system: 'macOS', system_version: null, architecture: 'aarch64' },
    });
    expect(asTyped({ ...answer, machine: NOT_THERE }).machine).toBeNull();
  });
  it('is unchanged when the agent has everything', () => {
    const whole: MachineStatsResponse = {
      cid: 0n, request_id: 'r', agent: { version: '1.2.3', uptime_s: 1n, memory_bytes: 5n, cpu_percent: 0 },
      machine: { cpu: { percent: 0, per_core: [0] }, cores: 1, memory_used_bytes: 1n, memory_total_bytes: 2n, system: 'macOS', system_version: '27.4', architecture: 'aarch64' },
    };
    expect(asTyped(whole)).toStrictEqual(whole);
  });
});
