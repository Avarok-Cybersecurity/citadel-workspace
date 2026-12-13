/** "Copy a problem report" on the could-not-start page carries how this window reached the agent. */
import { describe, it, expect } from 'vitest';
import { bootReportText } from '../boot-report';
import type { ConnectionEvent } from '../connection-trace';

const TRACE: readonly ConnectionEvent[] = [
  { at: 1_765_618_200_000, window: '0a1b2c3d', kind: 'page', detail: 'load:reload:controlled' },
  { at: 1_765_618_201_000, window: '0a1b2c3d', kind: 'socket-down', detail: '1006' },
];

describe('the boot-failure report text', () => {
  it('holds the connection trace beside the error and the console', () => {
    const report: Record<string, unknown> = JSON.parse(bootReportText(new Error('chunk failed'), { build: 77, console: [], connection: TRACE })) as Record<string, unknown>;
    expect(report).toMatchObject({ surface: 'app.boot-failed', build: 77, console: [], connection: TRACE });
    expect(report.error).toContain('chunk failed');
  });

  it('still redacts the error', () => {
    const text: string = bootReportText(new Error('failed at https://tenant.example.com/x?token=abc'), { build: 1, console: [], connection: [] });
    expect(text).not.toContain('tenant.example.com');
  });
});
