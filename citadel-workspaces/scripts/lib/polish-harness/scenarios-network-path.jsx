/**
 * The network path dialog, unmodified, over the approved mockup's sample network (test/network-
 * topology-sample.ts) fed into the app's own store, with an agent stand-in that answers a pin or an
 * unpin the way the agent does: with a PathSelection. Behind it, a call header with the route chip.
 *
 *   network-path                  Sam, Video/Audio media, our relay in use (the mockup's first view)
 *   network-path-messaging        Sam, Messaging, direct
 *   network-path-pinned-failing   Sam, Messaging pinned to a direct path that has failed
 *   network-path-chosen-left      Sam, media chosen onto Direct, left for our relay after it failed
 *   network-path-chosen-kept      Sam, Messaging chosen onto the server relay while our relay still works
 *   network-path-pinned-floor     Sam, media pinned to our relay while it is below the floor (the mockup's warning)
 *   network-path-floor            Sam, media over a relay that dropped below the media floor
 *   network-path-volunteer        Priya, media through Jordan the volunteer
 *   network-path-no-policy        Sam, media, before the agent states a policy: its route order, no floor line
 *   network-path-no-map           an agent that reports no graph
 *   network-path-relay-ips        Sam, media, each relay's address given: relay 1's resolved, Cloudflare's not
 *   network-path-webtransport     Sam, Messaging; relay 1 runs a WebTransport edge measured as a standby to the server
 *   network-path-webtransport-active  the same, after the session moved onto that edge: the WebSocket is the standby
 *   network-path-direct-call      Sam, media direct, the server alone at the bottom right where the minimap sits (live, 0.15.30)
 *   network-path-relays-unavailable  the same call, whose relay lookup timed out a minute ago: the panel says so
 *   network-path-slow-relay       Sam's call over our relay on TLS, 420 ms end to end: the agent reads the route whole, not hop by hop
 *   network-path-older-agent      the same call from an agent that called every relay the peer's and every leg TURN-UDP
 *   network-path-live             Sam, media, a new snapshot every second whose round trips move, as a live agent sends them
 */
import { useState } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { NetworkPathDialog } from '@/components/network-path/NetworkPathDialog';
import { ConnectionPathLabel } from '@/components/p2p/ConnectionPathLabel';
import { networkPathStore } from '@/lib/network-path/session-network';
import { relayLookups } from '@/lib/ice-servers/relay-lookups';
import { sampleTopologyWithWebTransport } from '@/test/network-topology-sample-wt';
import { directCallSelections, sampleDirectCallTopology } from '@/test/network-topology-sample-direct';
import { DOWN, sampleLinks, samplePolicy, sampleSelection, sampleSelections, sampleTopology, SAMPLE_CIDS, SPEC, W } from '@/test/network-topology-sample';

const ME = SAMPLE_CIDS.me;
let seq = 1n;

/**
 * A snapshot as a session with a stated policy sends it, unless `extras` says otherwise.
 * @param {readonly import('@/test/network-topology-sample').Link[]} links
 * @param {import('@/lib/network-path/wire').WireSelection[]} selections
 * @param {import('@/test/network-topology-sample').SampleExtras} [extras]
 */
function feed(links, selections, extras = { policy: samplePolicy() }) {
  seq += 1n;
  networkPathStore.ingestTopology(ME, sampleTopology(seq, Date.now() - 4000, links, extras));
  for (const s of selections) networkPathStore.ingestSelection(ME, s);
}

/** @param {bigint} cid @returns {keyof typeof SAMPLE_CIDS} */
const peerByCid = (cid) => {
  const name = /** @type {(keyof typeof SAMPLE_CIDS)[]} */ (Object.keys(SAMPLE_CIDS)).find((k) => SAMPLE_CIDS[k] === cid);
  if (name === undefined) throw new Error(`no sample peer has cid ${cid.toString()}`);
  return name;
};
const RELAY = { direct: [], volunteer: ['jordan'], owned_relay: ['txe'], cloudflare_turn: ['turn'], server_relay: ['srv'] };

/**
 * Answers as the agent would: a pin comes back as the selection; an unpin keeps the path, now under
 * Auto; a pin no path can honour (media on the server relay, any volunteer path) is refused.
 */
const agentStandIn = {
  follow: () => () => undefined,
  async refresh() {},
  /** The workspace answers as it did live, three relays, unless the scenario recorded its own lookup. */
  async askRelays(cid) {
    if (relayLookups.get(cid) === null) relayLookups.record(cid, { kind: 'given', count: 3, atMs: Date.now() });
  },
  async send(_cid, command) {
    if (command.kind === 'pin' && (command.category === 'volunteer' || (command.category === 'server_relay' && command.cls === 'media'))) {
      throw new Error(command.category === 'volunteer' ? 'a volunteer path cannot be pinned' : 'call media cannot be pinned to the server relay');
    }
    const peer = peerByCid(command.peerCid);
    const wireClass = command.cls === 'messaging' ? 'reliable' : 'unreliable';
    const current = networkPathStore.get(ME).choices.get(`${SPEC[peer].p.x},${SPEC[peer].p.y},${SPEC[peer].p.z}`)?.get(command.cls);
    const category = command.kind === 'pin' ? command.category : current?.category ?? 'direct';
    networkPathStore.ingestSelection(ME, sampleSelection(peer, wireClass, category, RELAY[category], command.kind === 'pin'));
  },
};

function Stage({ peer = SAMPLE_CIDS.sam, cls, label }) {
  const [open, setOpen] = useState(true);
  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background">
        <div className="flex h-[56px] items-center gap-[10px] border-b border-border bg-card px-[16px]">
          <span className="grid h-[32px] w-[32px] place-items-center rounded-full bg-primary/15 text-[13px] font-semibold text-primary-accent">S</span>
          <div className="flex min-w-0 flex-col">
            <b className="text-[14px] text-foreground">Sam</b>
            <span className="flex items-center gap-[6px] text-[12px] text-muted-foreground">On call 12:04 ·
              <ConnectionPathLabel label={{ text: label, tooltip: 'Call media goes through a relay, encrypted end to end.', kind: label === 'Direct' ? 'direct' : 'relayed' }} onOpenPath={() => setOpen(true)} />
            </span>
          </div>
        </div>
        <NetworkPathDialog open={open} onOpenChange={setOpen} sessionCid={ME} peerCid={peer} initialClass={cls} agent={agentStandIn} />
        <Toaster />
      </div>
    </TooltipProvider>
  );
}

function scenario(setup, props) {
  return function NetworkPathScenario() {
    useState(setup);
    return <Stage {...props} />;
  };
}

/** @typedef {import('@/test/network-topology-sample').Link} Link */
/** @returns {Link[]} */
const failDirectToSam = () => sampleLinks().map((l) => (l[0] === 'me' && l[1] === 'sam' ? /** @type {Link} */ ([l[0], l[1], DOWN, { ...l[3], state: 'failed' }]) : l));
/** The agent's verdict on that relay for media: loss and jitter past the floor, the round trip within it. */
/** @type {import('@/test/network-topology-sample').SampleExtras} */
const MEDIA_BREACH = { policy: samplePolicy(), breaches: { sam: [{ traffic_class: 'unreliable', breaches: { rtt: false, loss: true, jitter: true } }] } };
/** @returns {Link[]} */
const degradeRelay = () => sampleLinks().map((l) => (l[0] === 'txe' && l[1] === 'sam' ? /** @type {Link} */ ([l[0], l[1], W(71, 48, 2.6, 6000, 'operated'), { ...l[3], state: 'degraded' }]) : l));

/**
 * Sam's call over relay 1, as the agent states a route: its first hop carries the route's figures, the
 * second only its cost. `older`: from an agent that did not say what it does not know.
 */
/** @param {boolean} older @returns {Link[]} */
const slowRelay = (older) => sampleLinks().filter((l) => l[1] !== 'alex').map((l) => {
  const known = older ? null : undefined;
  if (l[0] === 'me' && l[1] === 'txe') return /** @type {Link} */ ([l[0], l[1], SLOW, { ...l[3], transport: older ? 'turn_udp' : 'turns_tls', transport_known: known, routes: l[3].routes.filter((r) => r[1] === 'sam') }]);
  if (l[0] === 'txe' && l[1] === 'sam') return /** @type {Link} */ ([l[0], l[1], { ...DOWN, source: 'derived', cost: { ...DOWN.cost, class: 'operated' } }, { ...l[3], transport: older ? 'turn_udp' : 'web_rtc_data_channel', transport_known: known }]);
  return l;
});
const SLOW = W(420, 12, 0.4, 6000, 'operated');
/** @type {import('@/test/network-topology-sample').SampleExtras} */
const SLOW_BREACH = { policy: samplePolicy(), breaches: { sam: [{ traffic_class: 'unreliable', breaches: { rtt: true, loss: false, jitter: false } }] } };
const samOnRelay = () => sampleSelections().filter((s) => s.peer_cid === SAMPLE_CIDS.sam);

/** Relay 1 resolved to an IPv4 and an IPv6 address; Cloudflare's name not (yet) resolved. */
/** @type {import('@/test/network-topology-sample').SampleExtras} */
const RELAY_ADDRESSES = {
  policy: samplePolicy(),
  relays: {
    txe: { address: 'turn1.example.net', ips: ['203.0.113.7', '2001:db8::7'] },
    txu: { address: 'turn2.example.net', ips: ['198.51.100.20'] },
    turn: { address: 'turn.cloudflare.example', ips: null },
  },
};
/** The WT sample with the edge in `state`, and the session's selections, as a WT-capable agent sends it. */
/** @param {import('@/lib/network-path/web-transport').WebTransportState} state */
function feedWebTransport(state) {
  seq += 1n;
  networkPathStore.ingestTopology(ME, sampleTopologyWithWebTransport(seq, Date.now() - 4000, state, { policy: samplePolicy() }));
  for (const s of sampleSelections()) networkPathStore.ingestSelection(ME, s);
}

/** The owner's live call: direct for both classes, no relay granted, the server where the minimap sits. */
function feedDirectCall() {
  seq += 1n;
  networkPathStore.ingestTopology(ME, sampleDirectCallTopology(seq, Date.now() - 4000, { policy: samplePolicy() }));
  for (const s of directCallSelections()) networkPathStore.ingestSelection(ME, s);
}

/** The live call again, with the relay lookup that never answered recorded as the lookup records it. */
function feedRelaysUnavailable() {
  relayLookups.record(ME, { kind: 'unreachable', cause: 'timed_out', reason: 'request failed: GetIceServers: no answer within 15000ms', atMs: Date.now() - 60_000 });
  feedDirectCall();
}

/** Each measured link's round trip and jitter moved by a few ms, as consecutive live reads differ. */
/** @param {number} tick @returns {Link[]} */
const jittered = (tick) => sampleLinks().map((l) => (l[2].rtt_ms == null ? l
  : /** @type {Link} */ ([l[0], l[1], W(l[2].rtt_ms + (tick % 3), (l[2].jitter_ms ?? 0) + (tick % 2), l[2].loss_pct ?? 0, l[2].throughput_kbps ?? 0, l[2].cost.class), l[3]])));

/** The agent emits whenever a read differs from the last, which with measured links is every second. */
function feedLive() {
  let tick = 0;
  feed(jittered(tick), sampleSelections());
  setInterval(() => { tick += 1; feed(jittered(tick), sampleSelections()); }, 1000);
}

export const NETWORK_PATH_SCENARIOS = {
  'network-path': scenario(() => feed(sampleLinks(), sampleSelections()), { cls: 'media', label: 'Relayed' }),
  'network-path-messaging': scenario(() => feed(sampleLinks(), sampleSelections()), { cls: 'messaging', label: 'Direct' }),
  'network-path-pinned-failing': scenario(() => feed(failDirectToSam(), [...sampleSelections(), sampleSelection('sam', 'reliable', 'direct', [], true, 'pinned_path_failing')]), { cls: 'messaging', label: 'Relayed' }),
  'network-path-chosen-left': scenario(() => feed(failDirectToSam(), [...sampleSelections(), { ...sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true, 'pinned_path_failing', 'failed'), pinned_path: 'direct', overridden: true }]), { cls: 'media', label: 'Relayed' }),
  'network-path-chosen-kept': scenario(() => feed(sampleLinks(), [...sampleSelections(), { ...sampleSelection('sam', 'reliable', 'owned_relay', ['txe'], true), pinned_path: 'server_relay', overridden: false }]), { cls: 'messaging', label: 'Relayed' }),
  'network-path-pinned-floor': scenario(() => feed(degradeRelay(), [...sampleSelections(), sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true, 'pinned_path_below_floor')], MEDIA_BREACH), { cls: 'media', label: 'Relayed' }),
  'network-path-floor': scenario(() => feed(degradeRelay(), sampleSelections(), MEDIA_BREACH), { cls: 'media', label: 'Relayed' }),
  'network-path-slow-relay': scenario(() => feed(slowRelay(false), samOnRelay(), { ...SLOW_BREACH, measured: { sam: SLOW } }), { cls: 'media', label: 'Relayed' }),
  'network-path-older-agent': scenario(() => feed(slowRelay(true), samOnRelay(), SLOW_BREACH), { cls: 'media', label: 'Relayed' }),
  'network-path-no-policy': scenario(() => feed(sampleLinks(), sampleSelections(), { policy: null }), { cls: 'media', label: 'Relayed' }),
  'network-path-volunteer': scenario(() => feed(sampleLinks(), sampleSelections()), { peer: SAMPLE_CIDS.priya, cls: 'media', label: 'Relayed' }),
  'network-path-relay-ips': scenario(() => feed(sampleLinks(), sampleSelections(), RELAY_ADDRESSES), { cls: 'media', label: 'Relayed' }),
  'network-path-webtransport': scenario(() => feedWebTransport('standby'), { cls: 'messaging', label: 'Direct' }),
  'network-path-webtransport-active': scenario(() => feedWebTransport('active'), { cls: 'messaging', label: 'Direct' }),
  'network-path-direct-call': scenario(feedDirectCall, { cls: 'media', label: 'Direct' }),
  'network-path-relays-unavailable': scenario(feedRelaysUnavailable, { cls: 'media', label: 'Direct' }),
  'network-path-live': scenario(feedLive, { cls: 'media', label: 'Relayed' }),
  'network-path-no-map': scenario(() => networkPathStore.forget(ME), { cls: 'media', label: 'Relayed' }),
};
