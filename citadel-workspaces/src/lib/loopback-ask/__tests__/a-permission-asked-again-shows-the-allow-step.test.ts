/**
 * After a dial has answered, the page counts loopback access as granted (loopback-ask.ts), so a
 * stale `prompt` reading does not bring the Allow step back. But when the agent is lost and the
 * probe then finds Chrome at `prompt`, it dials nothing (loopback-probe.ts `wait-to-be-asked`), and
 * a page still counting the old grant showed "Open Citadel from the menu bar" instead of Chrome's
 * Allow, which is the step that works. The probe's finding now reaches the ask store.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { ASK_START, effectiveAccess, loopbackAsk, nextAsk, type LoopbackAsk } from '../loopback-ask';
import { installedAgentRecovery, InstalledAgentUnreachableError, recoveryNeeded } from '@/lib/mobile-onboarding/installed-agent-recovery';

const grantedEarlier: LoopbackAsk = nextAsk(nextAsk(ASK_START, { kind: 'press' }), { kind: 'dial', answered: true });

afterEach((): void => {
  loopbackAsk.set(ASK_START);
  installedAgentRecovery.set('none');
});

describe('Chrome asking again after a grant this page saw', () => {
  it('a stale prompt reading alone keeps the grant (unchanged)', () => {
    expect(effectiveAccess(nextAsk(grantedEarlier, { kind: 'read', access: 'prompt' }), 'prompt')).toBe('granted');
  });

  it('a probe that found Chrome asking brings the Allow step back', () => {
    const after: LoopbackAsk = nextAsk(grantedEarlier, { kind: 'not-asked' });
    expect(effectiveAccess(after, 'prompt')).toBe('prompt');
    expect(after.phase).toBe('idle');
  });

  it('is told by the transport choice when nothing was dialled because Chrome was asking', () => {
    loopbackAsk.set(grantedEarlier);
    recoveryNeeded(new InstalledAgentUnreachableError('permission-not-asked'));
    expect(effectiveAccess(loopbackAsk.get(), 'prompt')).toBe('prompt');
    expect(installedAgentRecovery.get()).toBe('needed');
  });

  it('is not told when the agent was dialled and was silent', () => {
    loopbackAsk.set(grantedEarlier);
    recoveryNeeded(new InstalledAgentUnreachableError('silent'));
    expect(effectiveAccess(loopbackAsk.get(), 'prompt')).toBe('granted');
  });
});
