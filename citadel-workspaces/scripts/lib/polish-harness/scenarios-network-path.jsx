/**
 * The network path dialog, unmodified, over the approved mockup's sample network (test/network-
 * topology-sample.ts) fed into the app's own store, with an agent stand-in that answers a pin or an
 * unpin the way the agent does: with a PathSelection. Behind it, a call header with the route chip.
 *
 *   network-path                  Sam, Video/Audio media, our relay in use (the mockup's first view)
 *   network-path-messaging        Sam, Messaging, direct
 *   network-path-pinned-failing   Sam, Messaging pinned to a direct path that has failed
 *   network-path-pinned-floor     Sam, media pinned to our relay while it is below the floor (the mockup's warning)
 *   network-path-floor            Sam, media over a relay that dropped below the media floor
 *   network-path-volunteer        Priya, media through Jordan the volunteer
 *   network-path-no-map           an agent that reports no graph
 */
import { useState } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { NetworkPathDialog } from '@/components/network-path/NetworkPathDialog';
import { ConnectionPathLabel } from '@/components/p2p/ConnectionPathLabel';
import { networkPathStore } from '@/lib/network-path/session-network';
import { DOWN, sampleLinks, sampleSelection, sampleSelections, sampleTopology, SAMPLE_CIDS, SPEC, W } from '@/test/network-topology-sample';

const ME = SAMPLE_CIDS.me;
let seq = 1n;

function feed(links, selections) {
  seq += 1n;
  networkPathStore.ingestTopology(ME, sampleTopology(seq, Date.now() - 4000, links));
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

const failDirectToSam = () => sampleLinks().map((l) => (l[0] === 'me' && l[1] === 'sam' ? [l[0], l[1], DOWN, { ...l[3], state: 'failed' }] : l));
const degradeRelay = () => sampleLinks().map((l) => (l[0] === 'txe' && l[1] === 'sam' ? [l[0], l[1], W(71, 48, 2.6, 6000, 'operated'), { ...l[3], state: 'degraded' }] : l));

export const NETWORK_PATH_SCENARIOS = {
  'network-path': scenario(() => feed(sampleLinks(), sampleSelections()), { cls: 'media', label: 'Relayed' }),
  'network-path-messaging': scenario(() => feed(sampleLinks(), sampleSelections()), { cls: 'messaging', label: 'Direct' }),
  'network-path-pinned-failing': scenario(() => feed(failDirectToSam(), [...sampleSelections(), sampleSelection('sam', 'reliable', 'direct', [], true, 'pinned_path_failing')]), { cls: 'messaging', label: 'Relayed' }),
  'network-path-pinned-floor': scenario(() => feed(degradeRelay(), [...sampleSelections(), sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true, 'pinned_path_below_floor')]), { cls: 'media', label: 'Relayed' }),
  'network-path-floor': scenario(() => feed(degradeRelay(), sampleSelections()), { cls: 'media', label: 'Relayed' }),
  'network-path-volunteer': scenario(() => feed(sampleLinks(), sampleSelections()), { peer: SAMPLE_CIDS.priya, cls: 'media', label: 'Relayed' }),
  'network-path-no-map': scenario(() => networkPathStore.forget(ME), { cls: 'media', label: 'Relayed' }),
};
