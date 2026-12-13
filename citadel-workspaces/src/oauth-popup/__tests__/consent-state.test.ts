import { describe, expect, it } from 'vitest';
import { grantsToAuthorize, initialScreen, nextScreen, type ConsentScreen } from '../consent-state';
import { consentView } from './consent-fixtures';

function onConsent(): ConsentScreen {
  const signingIn: ConsentScreen = nextScreen(initialScreen(false), { kind: 'submitted' });
  return nextScreen(signingIn, { kind: 'described', view: consentView() });
}

describe('the consent screens', () => {
  it('start with every available grant on and nothing else', () => {
    const screen: ConsentScreen = onConsent();
    expect(screen.step === 'consent' && [...screen.chosen]).toEqual(['profile', 'renew']);
    expect(grantsToAuthorize(screen)).toEqual(['profile', 'renew']);
  });

  it('switch only grants the kernel offers as available', () => {
    let screen: ConsentScreen = onConsent();
    screen = nextScreen(screen, { kind: 'toggled', grant: 'members.read' });
    screen = nextScreen(screen, { kind: 'toggled', grant: 'tree.read' });
    screen = nextScreen(screen, { kind: 'toggled', grant: 'renew' });
    expect(screen.step === 'consent' && [...screen.chosen]).toEqual(['profile']);
    expect(grantsToAuthorize(screen)).toEqual(['profile']);
  });

  it('never send a grant that is not available, whatever is switched on', () => {
    const screen: ConsentScreen = { step: 'consent', view: consentView(), chosen: new Set(['profile', 'members.read', 'tree.read']), busy: false };
    expect(grantsToAuthorize(screen)).toEqual(['profile']);
  });

  it('do not switch while a decision is in flight', () => {
    const deciding: ConsentScreen = nextScreen(onConsent(), { kind: 'deciding' });
    expect(nextScreen(deciding, { kind: 'toggled', grant: 'renew' })).toBe(deciding);
  });

  it('refuse events that cannot happen on a screen', () => {
    expect(() => nextScreen(initialScreen(true), { kind: 'submitted' })).toThrow(/cannot happen/);
    expect(() => nextScreen(initialScreen(false), { kind: 'described', view: consentView() })).toThrow(/cannot happen/);
    expect(() => nextScreen(onConsent(), { kind: 'finished', outcome: { kind: 'denied', iss: 'i' } })).toThrow(/cannot happen/);
  });
});
