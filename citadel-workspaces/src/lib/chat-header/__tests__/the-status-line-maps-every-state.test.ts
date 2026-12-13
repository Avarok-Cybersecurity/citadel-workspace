/**
 * Every state of the chat header's status line, as the approved design draws it: presence as quiet
 * text with a coloured dot, your pause ahead of presence, the route only while a link is up, and one
 * security chip whose tone carries one meaning (green safe, neutral check, red act now).
 */
import { describe, expect, it } from 'vitest';
import { CUSTOM_STATUS_MAX, getStatusDisplay, showsRoute, statusLineOf, type StatusDisplay } from '../status-display';
import { securityChipOf, typingAnnouncement, type SecurityChipState } from '../security-chip';
import { MessagingLayerType } from '@/types/messaging-layer';
import type { PeerPresence } from '@/lib/p2p';

const of = (status: MessagingLayerType, extra: Partial<PeerPresence> = {}): PeerPresence => ({ status, lastUpdate: 0, ...extra }) as PeerPresence;

describe('presence on the status line', () => {
  it.each([
    [of(MessagingLayerType.Online), 'Online', 'bg-success'],
    [of(MessagingLayerType.Away), 'Away', 'bg-warning'],
    [of(MessagingLayerType.Offline), 'Offline', 'bg-muted-foreground'],
    [of(MessagingLayerType.CustomState, { customText: 'In a meeting' }), 'In a meeting', 'bg-primary'],
  ] as const)('reads %o as "%s", the word quiet and only the dot coloured', (presence: PeerPresence, text: string, dot: string) => {
    expect(getStatusDisplay(presence, false, true)).toMatchObject({ text, color: dot, textColor: 'text-muted-foreground' });
  });

  it("paints a custom status's dot in the peer's own colour", () => {
    const status: StatusDisplay | null = getStatusDisplay(of(MessagingLayerType.CustomState, { customText: 'Focus', customColor: '#B9A6FF' }), false, true);
    expect(status).toMatchObject({ color: undefined, customColor: '#B9A6FF' });
  });

  it(`cuts a custom status at ${CUSTOM_STATUS_MAX} characters`, () => {
    const text: string | undefined = getStatusDisplay(of(MessagingLayerType.CustomState, { customText: 'Out until the twentieth of January' }), false, true)?.text;
    expect(text).toHaveLength(CUSTOM_STATUS_MAX);
    expect(text?.endsWith('…')).toBe(true);
    expect(getStatusDisplay(of(MessagingLayerType.CustomState, { customText: 'x'.repeat(CUSTOM_STATUS_MAX) }), false, true)?.text).toBe('x'.repeat(CUSTOM_STATUS_MAX));
  });

  it('keeps what the peer chose to say (Away, their own status) while the link is up; a live link outranks a stale Offline', () => {
    expect(getStatusDisplay(of(MessagingLayerType.Away), true, true)?.text).toBe('Away');
    expect(getStatusDisplay(of(MessagingLayerType.CustomState, { customText: 'In a meeting' }), true, true)?.text).toBe('In a meeting');
    expect(getStatusDisplay(of(MessagingLayerType.Offline), true, true)?.text).toBe('Online');
    expect(getStatusDisplay(null, true, true)?.text).toBe('Online');
  });

  it('puts your pause ahead of anything the peer said, in amber', () => {
    expect(statusLineOf(true, of(MessagingLayerType.Online), true, true)).toMatchObject({ text: 'Paused', color: 'bg-warning', textColor: 'text-warning-emphasis' });
    expect(statusLineOf(false, of(MessagingLayerType.Away), false, true)?.text).toBe('Away');
  });
});

describe('the route', () => {
  it.each([
    [false, true, false, true],
    [false, false, true, true],
    [false, false, false, false],
    [true, true, false, false],
    [true, false, true, false],
  ])('paused=%s connected=%s healing=%s shows it: %s', (paused: boolean, connected: boolean, healing: boolean, shown: boolean) => {
    expect(showsRoute(paused, connected, healing)).toBe(shown);
  });
});

describe('the security chip', () => {
  it.each([
    ['verified', 'safe', 'lock', 'Encrypted · Verified', 'End-to-end encrypted, identity verified'],
    ['unverified', 'neutral', 'lock', 'Encrypted · Verify', 'End-to-end encrypted, identity not verified'],
    ['changed', 'alert', 'warning', 'Key changed · Review', 'Key changed, review the new key before you send'],
  ] as const)('%s: %s tone, %s icon, "%s"', (kind, tone, icon, label, name) => {
    expect(securityChipOf(kind)).toEqual({ tone, icon, label, name });
  });

  it('claims only encryption while the agent has not answered', () => {
    expect(securityChipOf(null)).toEqual({ tone: 'neutral', icon: 'lock', label: 'End-to-end encrypted', name: 'End-to-end encrypted' });
  });

  it('gives each kind its own tone and wording', () => {
    const states: SecurityChipState[] = (['verified', 'unverified', 'changed'] as const).map(securityChipOf);
    expect(new Set(states.map((s) => s.tone)).size).toBe(3);
    expect(new Set(states.map((s) => s.label)).size).toBe(3);
  });
});

describe('typing', () => {
  it('names who is typing for a screen reader, and says nothing otherwise', () => {
    expect(typingAnnouncement('Ada', true)).toBe('Ada is typing');
    expect(typingAnnouncement('Ada', false)).toBe('');
  });
});
