import { describe, expect, it } from 'vitest';
import type { VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { agreeAction, consentDue, serversToAnnounce } from '../consent';
import { FRANKFURT, LISBON, MIRA, offView, UNCHOSEN } from './vpn-view-fixtures';

const on = (over: Partial<VpnSettings> = {}): VpnSettings => ({ ...UNCHOSEN, enabled: true, ...over });
const WS: string = 'Tidewater Labs';

describe('turning VPN on asks consent once per subject, from what the agent recorded (03 §3.7)', () => {
  it("a workspace's servers need the workspace's consent until the agent holds it", () => {
    expect(consentDue(offView({ workspace_agreed: false }), on(), WS)).toEqual({ kind: 'workspace', workspace: WS });
    expect(consentDue(offView({ workspace_agreed: false }), on({ server: { WorkspaceServer: { cid: FRANKFURT.cid } } }), WS)).toEqual({ kind: 'workspace', workspace: WS });
    expect(consentDue(offView({ workspace_agreed: true }), on(), WS)).toBeNull();
  });

  it("a person's connection needs that person's consent, named", () => {
    const view: VpnView = offView({ offered: [FRANKFURT, { ...MIRA, agreed: false }] });
    expect(consentDue(view, on({ server: { Person: { cid: MIRA.cid } } }), WS)).toEqual({ kind: 'person', cid: MIRA.cid, name: 'Mira Okafor', identity: 'ab12', records: 'Counts' });
    expect(consentDue(offView(), on({ server: { Person: { cid: MIRA.cid } } }), WS)).toBeNull();
  });

  it('turning off, or Automatic with only people offered, needs none', () => {
    expect(consentDue(offView({ workspace_agreed: false }), UNCHOSEN, WS)).toBeNull();
    expect(consentDue(offView({ workspace_agreed: false, offered: [MIRA] }), on(), WS)).toBeNull();
  });

  it('agreeing is the agent action for that subject', () => {
    expect(agreeAction({ kind: 'workspace', workspace: WS })).toBe('AgreeWorkspace');
    expect(agreeAction({ kind: 'person', cid: MIRA.cid, name: 'Mira Okafor', identity: 'ab12', records: 'Counts' })).toEqual({ AgreePerson: { cid: MIRA.cid, identity: 'ab12', records: 'Counts' } });
  });
});

describe('a server the workspace added later is announced before it can be picked (11, threat 3)', () => {
  it('names only workspace rows new since the agreement', () => {
    const view: VpnView = offView({ offered: [FRANKFURT, { ...LISBON, new_since_agreed: true }, MIRA] });
    expect(serversToAnnounce(view).map((s) => s.label)).toEqual(['Lisbon']);
  });

  it('before any agreement, the consent itself covers the list', () => {
    expect(serversToAnnounce(offView({ workspace_agreed: false, offered: [{ ...LISBON, new_since_agreed: true }] }))).toEqual([]);
  });
});
