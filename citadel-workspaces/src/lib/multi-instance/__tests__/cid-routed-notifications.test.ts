import { describe, it, expect } from 'vitest';

/**
 * Tests pinning CID extraction for every notification type listed in
 * `CID_ROUTED_NOTIFICATIONS`. The router's correctness hinges on
 * `extractTargetCid` finding a CID for each of these notification
 * shapes — if it returns `null`, the router falls through to its
 * self-heal path and the message is processed on the leader tab
 * instead of being forwarded to the owning follower.
 *
 * The three new File-Transfer entries (`FileTransferRequestNotification`,
 * `FileTransferStatusNotification`, `FileTransferTickNotification`)
 * were added to `CID_ROUTED_NOTIFICATIONS` to stop the leader from
 * broadcasting file-transfer prompts to unrelated tabs (see
 * citadel-internal-service round-2 P-B fix in PR #55). Without these
 * tests, a future shape change (e.g. nesting the cid under a different
 * key, or renaming the field) would silently downgrade the file
 * transfer flow to leader-tab-only delivery.
 */

import {
  CID_ROUTED_NOTIFICATIONS,
} from '../routing-rules';
import { extractTargetCid } from '../message-routing';

const targetCid: "1281805798482117626" = '1281805798482117626';
const sender_cid: "18170202856123884154" = '18170202856123884154';

function notification(type: string, payload: Record<string, unknown>): Record<string, unknown> {
  return { [type]: payload };
}

describe('CID_ROUTED_NOTIFICATIONS — every entry has extractable CID', () => {
  // Build the canonical message shape for each notification type so the
  // router can find `cid` at the expected location. If a new entry is
  // added to `CID_ROUTED_NOTIFICATIONS` without a corresponding shape
  // here, the loop test below will fail and force the author to add
  // coverage.
  const SHAPES: Record<string, Record<string, unknown>> = {
    PeerRegisterNotification: { cid: targetCid, peer_cid: sender_cid, peer_username: 'alice', request_id: 'r1' },
    PeerConnectNotification: { cid: targetCid, peer_cid: sender_cid, request_id: 'r2' },
    MessageNotification: { cid: targetCid, peer_cid: sender_cid, message: [1, 2, 3], request_id: 'r3' },
    FileTransferRequestNotification: { cid: targetCid, peer_cid: sender_cid, metadata: { object_id: '42' }, request_id: 'r4' },
    FileTransferStatusNotification: { cid: targetCid, peer_cid: sender_cid, status: 'in-progress', request_id: 'r5' },
    FileTransferTickNotification: { cid: targetCid, peer_cid: sender_cid, transmitted_bytes: 1024, request_id: 'r6' },
    // Media frames carry request_id: null — they are unsolicited, so `cid` is
    // the ONLY thing that can route them. Routed any other way, a second
    // session in the same browser would receive another session's call.
    MediaFrameNotification: { cid: targetCid, peer_cid: sender_cid, track: 1, kind: 1, sequence: 7, timestamp: 0, flags: 1, payload: [1, 2], request_id: null },
    MediaGapNotification: { cid: targetCid, peer_cid: sender_cid, track: 1, missing_from: 4, missing_to: 6, request_id: null },
    MediaFramesDroppedNotification: { cid: targetCid, peer_cid: sender_cid, track: 1, request_id: null },
    MediaRateNotification: { cid: targetCid, peer_cid: sender_cid, picture_bits_per_second: 300_000, request_id: null },
    // The generated binding: { cid, peer_cid, message, group_key, request_id }.
    GroupMessageNotification: { cid: targetCid, peer_cid: sender_cid, message: [1, 2, 3], group_key: { cid: sender_cid, mgid: '42' }, request_id: 'r7' },
    // No peer_cid on this one: the agent's failure answer carries the sender's
    // own cid, a reason, and a transport-frame request_id.
    MessageSendFailure: { cid: targetCid, message: 'Peer connection for 42 not found', request_id: 'r9' },
    // The generated binding: { cid, peer_cid, path, upgrading, request_id }. Unsolicited, so
    // request_id is always null and `cid` is the only route to the owning tab.
    PeerPathChangedNotification: { cid: targetCid, peer_cid: sender_cid, path: 'direct', upgrading: false, request_id: null },
    // The agent's server-link notifications (types/agent-reconnect.ts): no
    // request_id and no peer, so `cid` is the only way to the owning tab.
    ServerConnectionLost: { cid: targetCid, reconnecting: true, request_id: null },
    ServerReconnected: { cid: targetCid, request_id: null },
    ServerReconnectFailed: { cid: targetCid, reason: 'The server did not accept the session', request_id: null },
    // The session's resume credential ran out (lib/resume/expiry-notice.ts): it answers no
    // request, so `cid` is the only way to the tab that must say so.
    ResumeCredentialExpired: { cid: targetCid, valid_until_utc: 1_700_000_000_000n, request_id: null },
    // The connection supervisor's report (types/agent-supervisor.ts): unsolicited,
    // so `cid` is the only route to the tab that holds the session it names.
    // With the generated binding's retry fields (agent kernel/retry_notice.rs).
    ContactsRemovedNotification: { cid: targetCid, removed: [{ peer_cid: 5n, peer_username: 'sam', ended_by: 'Peer', at_ms: 9n }], request_id: null },
    SupervisorNotification: { cid: targetCid, peer_cid: null, state: 'Degraded', request_id: null, retrying: 'ServerSignIn', attempt: 3, reason: 'Unreachable', next_retry_ms: 8000 },
    // Multi-window (agent 0.8.6). A conversation change goes to every window of
    // the account; its request_id, when set, is the asking window's send, and
    // routed by it the event would consume the pending entry its answer needs.
    ConversationEvent: { cid: targetCid, peer_cid: sender_cid, seq: 1n, kind: 'Appended', message: null, message_id: 'm1', metadata: null, account_username: 'bob', peer_username: 'alice', preview: 'hi', request_id: 'r10' },
    SessionRoleNotification: { cid: targetCid, role: 'Secondary', attached: 2, request_id: null },
    // The generated binding: { cid, peer_cid, frame, request_id }. `cid` is the account whose
    // app host the frame is for; request_id, when set, is the sending peer's.
    IhttpFrameNotification: { cid: targetCid, peer_cid: sender_cid, frame: [0xa1, 1, 2], request_id: 'r11' },
    // The generated binding: { cid, group_key, refusal, request_id }; the agent never sets request_id.
    GroupMessageRefusedNotification: { cid: targetCid, group_key: { cid: sender_cid, mgid: 3n }, refusal: { RateLimited: { max_per_second: 2 } }, request_id: null },
    // The generated bindings: a send's report names that send, which its success already answered.
    GroupMessageResponse: { cid: targetCid, group_key: { cid: sender_cid, mgid: 3n }, delivery: { Relayed: { delivered: [], stored: [], not_delivered: [] } }, request_id: 'r12' },
    GroupOwnershipTransferredNotification: { cid: targetCid, group_key: { cid: sender_cid, mgid: 3n }, owner: 4n, previous: 5n, request_id: null },
    GroupRestoredNotification: { cid: targetCid, group_key: { cid: sender_cid, mgid: 3n }, source: 'Backup', request_id: null },
    // The generated binding: { cid, peer_cid, pinned_fingerprint, presented_fingerprint, request_id }.
    PeerIdentityKeyChangedNotification: { cid: targetCid, peer_cid: sender_cid, pinned_fingerprint: 'aaaa-bbbb-cccc-dddd', presented_fingerprint: 'eeee-ffff-gggg-hhhh', request_id: null },
    // The generated bindings (app_session.rs): `cid` is the member's session, `server_cid` the
    // agent-held account's on the external server, which must never be read as the route.
    AppSessionState: { cid: targetCid, request_id: null, install_id: 'inst-1', session: 7, server_cid: sender_cid, state: 'connected' },
    AppSessionMessage: { cid: targetCid, request_id: null, install_id: 'inst-1', session: 7, body: [1, 2, 3] },
    // The generated bindings (agent types topology/selection.rs): unsolicited, so `cid` is the
    // only route; a peer_cid inside the selection must never be read as the route.
    NetworkTopologyNotification: { cid: targetCid, topology: { schema_version: 1, agent_instance: 1n, seq: 1n, my_node: { x: 32768, y: 32768, z: 0, inbound_edges: [], outbound_edges: [], kind: 'me', label: 'This device', cid: targetCid, nat_behaviour: 'unknown', presence: 'online' }, nodes: [], timestamp: 0n, omitted_peers: 0, policy: null }, request_id: null },
    PathSelectionNotification: { cid: targetCid, selection: { peer_cid: sender_cid, peer: { x: 1, y: 2, z: 1 }, traffic_class: 'unreliable', category: 'owned_relay', hops: [], pinned: false, reason: 'initial', warning: null }, request_id: null },
    // The generated binding (agent types volunteer.rs): `cid` is the volunteering session; the
    // pair it helps is in `between`, never the route.
    VolunteerTunnelNotification: { cid: targetCid, request_id: null, event: { started: { between: [sender_cid, 77n] } } },
    // The generated binding (agent types vpn.rs): `cid` is the session; `status.server`, `status.relay`
    // and each offered server's cid are other accounts, never the route.
    VpnNotification: {
      cid: targetCid, request_id: null,
      settings: { enabled: true, server: { WorkspaceServer: { cid: sender_cid } }, send_through: 'All', local_network: true, block_when_dropped: true, path: 'Automatic', profile: 'Balanced', consents: { workspaces: [], people: [] } },
      status: { state: 'Blocked', server: sender_cid, relay: 77n, rtt_ms: null, sent_bps: 0n, received_bps: 0n, resolvers: ['9.9.9.9'] },
      support: 'Ready', offered: [{ cid: sender_cid, label: 'Frankfurt', region: null, source: 'Workspace', records: 'Counts', online: true }],
    },
    // The generated binding (agent types vpn_offer.rs): `used_by` and the people chosen are other accounts.
    VpnOfferNotification: {
      cid: targetCid, request_id: null, cannot_lend: null, state: 'On', used_by: [sender_cid],
      offer: { enabled: true, to: { Chosen: { people: [sender_cid], rooms: [] } }, limits: { total_kbps: 50_000, per_person_kbps: 20_000 }, blocked_ports: [] },
    },
    AppNoticeNotification: { cid: targetCid, request_id: null, late: false, shown_natively: false, notice: { id: 'reminder:e1:1', app_id: 'net.avarok.calendar', node_id: 'n1', title: 'Standup', body: 'Starts at 9:00' } },
  };

  it('has a test fixture for every CID-routed notification type', () => {
    // Adding to CID_ROUTED_NOTIFICATIONS without adding a SHAPES entry
    // fails the next assertion loudly — the actual extraction tests
    // below would only fire for shapes I happened to know about.
    for (const type of CID_ROUTED_NOTIFICATIONS) {
      expect(SHAPES, `missing fixture for ${type}`).toHaveProperty(type);
    }
  });

  it('routes exactly these notifications by cid, and no fewer', () => {
    // The coverage check above is one-directional: it says every MEMBER has a
    // fixture. REMOVING a member shrinks the set, every remaining fixture still
    // extracts fine (the extractor is type-agnostic), and nothing fails —
    // so deleting 'MediaFrameNotification' would silently reinstate wrong-tab
    // call delivery, which is the exact defect this set exists to prevent.
    //
    // Written out rather than derived, so removing a member fails here and
    // adding one is a deliberate edit in two places.
    expect([...CID_ROUTED_NOTIFICATIONS].sort()).toEqual(
      [
        'AppNoticeNotification',
        'AppSessionMessage',
        'AppSessionState',
        'ContactsRemovedNotification',
        'ConversationEvent',
        'FileTransferRequestNotification',
        'FileTransferStatusNotification',
        'FileTransferTickNotification',
        'GroupMessageNotification',
        'GroupMessageRefusedNotification',
        'GroupMessageResponse',
        'GroupOwnershipTransferredNotification',
        'GroupRestoredNotification',
        'IhttpFrameNotification',
        'MediaFrameNotification',
        'MediaGapNotification',
        'MediaFramesDroppedNotification',
        'MediaRateNotification',
        'MessageNotification',
        'MessageSendFailure',
        'NetworkTopologyNotification',
        'PathSelectionNotification',
        'PeerConnectNotification',
        'PeerIdentityKeyChangedNotification',
        'PeerPathChangedNotification',
        'PeerRegisterNotification',
        'ResumeCredentialExpired',
        'ServerConnectionLost',
        'ServerReconnectFailed',
        'ServerReconnected',
        'SessionRoleNotification',
        'SupervisorNotification',
        'VolunteerTunnelNotification',
        'VpnNotification',
        'VpnOfferNotification',
      ].sort(),
    );
  });

  for (const type of Object.keys(SHAPES)) {
    it(`extracts target cid from ${type}`, () => {
      const msg: Record<string, unknown> = notification(type, SHAPES[type]);
      const extracted: string | null = extractTargetCid(msg);
      expect(extracted, `${type} should yield the recipient cid`).toBe(targetCid);
    });
  }

  it('extracts the nested cid even when the field also appears at the top level', () => {
    // Defensive: some pipelines wrap notifications with a top-level
    // `cid` AND a payload `cid`. The router checks top-level first, so
    // pin that precedence too.
    const otherCid: "9999999999999999999" = '9999999999999999999';
    const msg: { cid: "9999999999999999999"; FileTransferRequestNotification: Record<string, unknown>; } = { cid: otherCid, FileTransferRequestNotification: SHAPES.FileTransferRequestNotification };
    expect(extractTargetCid(msg)).toBe(otherCid);
  });

  it('falls back to peer_cid when cid is missing (documented secondary id)', () => {
    // `CID_FIELDS = ['cid', 'peer_cid', 'session_cid']` — `extractTargetCid`
    // walks the list in order. Pinning this so a future "tighten extraction
    // to cid-only" change has to remove the fallback explicitly rather than
    // by accident.
    const msg: Record<string, unknown> = notification('FileTransferRequestNotification', { peer_cid: sender_cid, metadata: { object_id: '42' } });
    expect(extractTargetCid(msg)).toBe(sender_cid);
  });

  it('returns null when no cid-like field is present anywhere', () => {
    // Required for the self-heal trigger path — extractTargetCid must
    // return null (not undefined or empty string) so the router's
    // `if (!targetCid)` branch reliably fires.
    const msg: Record<string, unknown> = notification('FileTransferRequestNotification', { metadata: { object_id: '42' }, request_id: 'r-no-cid' });
    expect(extractTargetCid(msg)).toBeNull();
  });
});
