// @vitest-environment node
/**
 * public/wake-seal/wake-display.js, the real file: the one core the service worker shows with and
 * the designer previews with. A rule set says, per kind, whether details show and which (sender,
 * kind, account line), and per sender mute, allow or its own choice. It never shows message text.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

interface Rendered { title: string; body: string; tag: string; renotify: boolean; requireInteraction: boolean; badge: boolean }
interface Core {
  render: (notice: unknown, rules: unknown) => Rendered;
  isRules: (rules: unknown) => boolean;
  DEFAULT_RULES: unknown;
  MAX_SENDERS: number;
}

function core(): Core {
  const holder: Record<string, unknown> = {};
  runInContext(readFileSync(resolve(__dirname, '../../../../public/wake-seal/wake-display.js'), 'utf8'), createContext(holder));
  return holder.CitadelWakeDisplay as Core;
}

const display: Core = core();
const wake = (kind: string, sender: string = 'alice'): Record<string, string | boolean> => ({
  version: '2', kind, issuedAtMs: '1', expiresAtMs: '2', server: 'acme.example', account: 'bob', deviceId: '0'.repeat(32),
  sender, senderName: 'Alice Liddell', token: 't'.repeat(43), hasText: false,
});
const show = (sender: boolean, type: boolean, header: boolean): { sender: boolean; type: boolean; header: boolean } => ({ sender, type, header });
function rules(details: boolean, shown: ReturnType<typeof show>, senders: Record<string, unknown> = {}): unknown {
  const kind: { details: boolean; show: ReturnType<typeof show> } = { details, show: shown };
  return { version: 1, kinds: { Basic: kind, Persistent: kind, Call: kind }, senders };
}
const text = (r: Rendered): [string, string] => [r.title, r.body];

describe('the display core', () => {
  it("shows the owner's default, sender and kind, when no rules are kept", () => {
    expect(display.isRules(display.DEFAULT_RULES)).toBe(true);
    expect(text(display.render(wake('Basic'), null))).toEqual(['Alice Liddell', 'Sent you a notification']);
    expect(display.render(wake('Basic'), null)).toMatchObject({ requireInteraction: false, badge: false, tag: 'citadel-wake:alice' });
    expect(display.render(wake('Persistent'), null)).toMatchObject({ requireInteraction: true, badge: true });
  });

  it('shows the generic notification for a catch-up or no notice, under the one catch-up tag', () => {
    const catchUp: Record<string, string> = { version: '2', kind: 'MailboxCatchUp', server: 'acme.example', account: 'bob', upTo: '9' };
    for (const notice of [null, catchUp, { kind: 'Text' }]) {
      expect(display.render(notice, null)).toEqual({ title: 'Citadel Workspaces', body: 'Something new is waiting', tag: 'citadel-wake', renotify: true, requireInteraction: false, badge: false });
    }
  });

  it('shows what each kind is set to show', () => {
    expect(text(display.render(wake('Call'), rules(true, show(false, false, true))))).toEqual(['Citadel Workspaces', 'bob · acme.example']);
    expect(text(display.render(wake('Call'), rules(true, show(false, false, false))))).toEqual(['Citadel Workspaces', 'Something new is waiting']);
    expect(text(display.render(wake('Basic'), rules(false, show(true, true, true))))).toEqual(['Citadel Workspaces', 'Something new is waiting']);
  });

  // Control: drop the `allow` branch in render → alice's details stay hidden.
  it("lets a sender's own rule mute, allow, or choose what shows", () => {
    const hidden: unknown = rules(false, show(true, true, false), { alice: { mode: 'allow', show: null } });
    expect(text(display.render(wake('Basic'), hidden))).toEqual(['Alice Liddell', 'Sent you a notification']);
    expect(text(display.render(wake('Basic', 'carol'), hidden))).toEqual(['Citadel Workspaces', 'Something new is waiting']);
    const muted: Rendered = display.render(wake('Call'), rules(true, show(true, true, false), { alice: { mode: 'mute', show: null } }));
    expect(muted).toMatchObject({ title: 'Citadel Workspaces', requireInteraction: false, badge: false });
    const own: unknown = rules(true, show(true, true, false), { alice: { mode: 'default', show: show(false, true, false) } });
    expect(text(display.render(wake('Basic'), own))).toEqual(['Citadel Workspaces', 'Sent you a notification']);
  });

  it('reads no rule set that is not one, and shows the generic text for it', () => {
    const tooMany: Record<string, unknown> = {};
    for (let i: number = 0; i <= display.MAX_SENDERS; i++) tooMany[`s${i}`] = { mode: 'mute', show: null };
    const proto: unknown = JSON.parse('{"version":1,"kinds":{"Basic":{"details":true,"show":{"sender":true,"type":true,"header":false}},"Persistent":{"details":true,"show":{"sender":true,"type":true,"header":false}},"Call":{"details":true,"show":{"sender":true,"type":true,"header":false}}},"senders":{"__proto__":{"mode":"allow","show":null}}}');
    for (const bad of [
      {}, { ...(rules(true, show(true, true, false)) as object), version: 2 }, rules(true, show(true, true, false), tooMany),
      rules(true, show(true, true, false), { alice: { mode: 'shout', show: null } }), rules(true, show(true, 'yes' as unknown as boolean, false)),
      rules(true, show(true, true, false), { '': { mode: 'mute', show: null } }),
    ]) {
      expect(display.isRules(bad), JSON.stringify(bad)).toBe(false);
      expect(text(display.render(wake('Basic'), bad))).toEqual(['Citadel Workspaces', 'Something new is waiting']);
    }
    expect(text(display.render(wake('Basic', '__proto__'), proto))[0]).toBe('Alice Liddell');
  });
});
