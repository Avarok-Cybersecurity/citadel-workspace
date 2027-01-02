import { describe, expect, it } from 'vitest';
import type { MachineStatsResponse } from 'citadel-internal-service-wasm-client';
import { agentWords, detailsText, HISTORY, linePath, machineFacts, memoryPercent, percentWords, uptimeWords, withReading, type BrowserFigures, type MachineView, type Versions } from '../figures';

const GB: bigint = 1024n ** 3n;
const BROWSER: BrowserFigures = { cores: 8, memoryGb: 8, userAgent: 'Test/1.0' };
const VERSIONS: Versions = { app: '0.15.45', build: '1000', agent: '0.15.44' };
const answer = (percent: number | null): MachineStatsResponse => ({
  cid: 0n, request_id: 'r',
  agent: { version: '0.15.45', uptime_s: 11_100n, memory_bytes: 90n * 1024n ** 2n, cpu_percent: percent === null ? null : 0.4 },
  machine: { cpu: percent === null ? null : { percent, per_core: [percent, percent] }, cores: 2, memory_used_bytes: 12n * GB, memory_total_bytes: 36n * GB, system: 'macOS', system_version: '27.4', architecture: 'aarch64' },
});
const live = (percent: number | null): MachineView => ({ kind: 'live', answer: answer(percent), history: [] });

describe('what About says of a computer', () => {
  it('keeps a minute of readings, and starts again at a first one', () => {
    let history: readonly number[] = [];
    for (let i: number = 0; i < HISTORY + 5; i += 1) history = withReading(history, answer(i));
    expect(history).toHaveLength(HISTORY);
    expect(history[HISTORY - 1]).toBe(HISTORY + 4);
    expect(withReading(history, answer(null))).toEqual([]);
  });

  it('draws the newest reading at the right edge, a full computer at the top', () => {
    expect(linePath([50], 59, 10)).toBe('');
    expect(linePath([0, 100], 59, 10)).toBe('M58.00 10.00 L59.00 0.00');
  });

  it('says how long the agent has run', () => {
    expect([59n, 60n, 11_100n, 7_200n, 90_000n, 172_800n].map(uptimeWords)).toEqual(['less than a minute', '1 minute', '3 hours 5 minutes', '2 hours', '1 day 1 hour', '2 days']);
  });

  it('rounds, and never passes the ends', () => {
    expect([11.67, 0, 0.4, 100].map(percentWords)).toEqual(['12%', '0%', 'under 1%', '100%']);
    expect([memoryPercent(1n, 0n), memoryPercent(40n, 36n), memoryPercent(9n, 36n)]).toEqual([0, 100, 25]);
  });

  it('labels what a browser says as the browser\'s, and leaves out what it does not say', () => {
    const missing: MachineView = { kind: 'missing', why: 'in-page' };
    expect(machineFacts(missing, BROWSER).map((f) => f.name)).toEqual(['Cores, as this browser says', 'Memory, as this browser says']);
    expect(machineFacts(missing, { ...BROWSER, cores: null, memoryGb: null })).toEqual([]);
    expect(agentWords({ ...VERSIONS, agent: null }, missing)).toBe('Not installed');
    expect(agentWords(VERSIONS, { kind: 'missing', why: 'older' })).toBe('0.15.44');
  });

  it('copies the versions and the figures, and nothing else', () => {
    expect(detailsText(VERSIONS, live(12), BROWSER).split('\n')).toEqual([
      'Citadel Workspaces: 0.15.45 (build 1000)',
      'Citadel Agent: 0.15.45, running for 3 hours 5 minutes',
      'CPU: 12%', 'Memory: 12 GB of 36 GB', 'Cores: 2', 'System: macOS 27.4', 'Processor type: ARM, 64-bit',
      'The agent uses: 90 MB of memory, under 1% of the CPU', 'Browser: Test/1.0',
    ]);
    expect(detailsText(VERSIONS, live(null), BROWSER)).not.toContain('CPU');
  });
});
