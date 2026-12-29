/** The WASM client gives an absent value as `undefined`; every reader of a VPN view gets null, as its type says. */
import { describe, expect, it } from 'vitest';
import type { VpnView } from 'citadel-internal-service-wasm-client';
import { vpnAnswerTo, vpnNotificationFor } from '../requests';
import { asTheClientGives } from './client-shape';
import { NOT_KNOWN, reported, withLive } from './live-path-fixtures';
import { connectedView, offView, SESSION } from './vpn-view-fixtures';

const unnamed: VpnView = withLive(connectedView({ state: { Reconnecting: { attempt: 1, next_try_ms: 0, because: null } } }), reported({ Contact: { cid: null } }, 1, { rtt_ms: null }));

describe('a VPN view as the page reads it', () => {
  it.each<[string, VpnView]>([['off', offView()], ['connected', withLive(connectedView(), NOT_KNOWN)], ['nested', unnamed]])('%s: the same from an answer and from a notification', (_name: string, view: VpnView) => {
    const raw: VpnView = asTheClientGives({ ...view, request_id: 'r' });
    expect(vpnAnswerTo({ VpnSettings: raw }, 'r')).toStrictEqual({ ok: true, view: { ...view, request_id: 'r' } });
    expect(vpnNotificationFor({ VpnNotification: raw }, SESSION)).toStrictEqual({ ...view, request_id: 'r' });
  });

  it('the shape under test has no null and keeps its keys', () => {
    const raw: VpnView = asTheClientGives(offView());
    expect('server' in raw.status && raw.status.server).toBeUndefined();
    expect(raw.offered[1]).toHaveProperty('region', undefined);
  });
});
