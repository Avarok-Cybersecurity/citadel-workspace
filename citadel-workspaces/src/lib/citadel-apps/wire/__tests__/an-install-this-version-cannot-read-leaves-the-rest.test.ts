/**
 * The installs list degrades one install at a time: an install record of today's exact shape is
 * read as today, and one carrying a field this version does not know is left out while every
 * other install stays. Before this, one such record refused the whole answer, and every app
 * disappeared for that member.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { installOf } from '@/test/app-install-fixture';
import { isAppInstall } from '../install-shape';
import { readAppsAnswer } from '../apps-answer';

const POLL: AppInstall = installOf('dev.poll', { SelfOnly: 'alice' }, { id: 'poll' });
const LANES: AppInstall = installOf('dev.lanes', 'Workspace', { id: 'lanes' });
const installs = (list: unknown[]): unknown => ({ Installs: { installs: list, disabled_for_me: [], peer_for_me: [] } });

describe('the installs list', () => {
  it('reads an install record without any new field exactly as today', () => {
    expect(isAppInstall(POLL)).toBe(true);
    expect(readAppsAnswer(installs([POLL, LANES]))).toEqual({ kind: 'installs', installs: [POLL, LANES], disabledForMe: [], peerForMe: [] });
  });

  it('leaves out an install with a field this version does not know and keeps the rest', () => {
    const later: Record<string, unknown> = { ...POLL, surfaces: ['node_tab'] };
    expect(isAppInstall(later)).toBe(false);
    expect(readAppsAnswer(installs([later, LANES]))).toEqual({ kind: 'installs', installs: [LANES], disabledForMe: [], peerForMe: [] });
  });

  it('still refuses an answer whose list is not a list', () => {
    expect(readAppsAnswer(installs('none' as unknown as unknown[]))).toEqual({ kind: 'malformed' });
  });
});
