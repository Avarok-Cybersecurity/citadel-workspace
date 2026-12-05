import { describe, it, expect } from 'vitest';
import { readHandedOffInvite, inviteFromPageUrl, handoffText } from '../invite-handoff';
import { inviteLink } from '@/lib/invite-link';

describe('reading an invite handed to the installed app', () => {
  it('accepts the invite link itself', () => {
    expect(readHandedOffInvite(inviteLink('https://app.example.test', 'acme.example.test'))).toEqual({ server: 'acme.example.test' });
  });

  it('accepts the bare address, as typed from the screen it was shown on', () => {
    expect(readHandedOffInvite('  acme.example.test:4433  ')).toEqual({ server: 'acme.example.test:4433' });
  });

  it('accepts a link pasted with text around it', () => {
    const pasted: string = `Join us: ${inviteLink('https://app.example.test', 'acme.example.test')} see you there`;
    expect(readHandedOffInvite(pasted)).toEqual({ server: 'acme.example.test' });
  });

  it('refuses what cannot be an address', () => {
    for (const raw of ['', '   ', 'two words', 'https://app.example.test/?join=1', 'a'.repeat(300)]) {
      expect(readHandedOffInvite(raw)).toBeNull();
    }
  });

  it('carries the server and nothing else, whatever else the link held', () => {
    const link: string = 'https://app.example.test/?join=1&server=acme.example.test&password=hunter2&token=abc';
    expect(readHandedOffInvite(link)).toEqual({ server: 'acme.example.test' });
    expect(handoffText('https://app.example.test', { server: 'acme.example.test' })).not.toMatch(/password|token|hunter2/);
  });
});

describe('the invite on the page that opened', () => {
  it('reads a join link', () => {
    expect(inviteFromPageUrl('https://app.example.test/?join=1&server=acme.example.test')).toEqual({ server: 'acme.example.test' });
  });

  it('reads nothing from a page that is not one', () => {
    expect(inviteFromPageUrl('https://app.example.test/')).toBeNull();
    expect(inviteFromPageUrl('https://app.example.test/?server=acme.example.test')).toBeNull();
  });
});

describe('what the browser hands over', () => {
  it('is the same invite link the dialog copies', () => {
    expect(handoffText('https://app.example.test', { server: 'acme.example.test' })).toBe(inviteLink('https://app.example.test', 'acme.example.test'));
  });
});
