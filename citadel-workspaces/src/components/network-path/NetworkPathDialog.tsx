/**
 * The network path dialog: the live graph beside the paths to one peer, one tab per traffic class.
 * Centred on a wide screen, a bottom sheet on a phone. Escape or the close button returns focus to
 * the chip that opened it (Radix restores it). Loaded only when a chip is pressed, with React Flow.
 */
import { useEffect, useMemo, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Route, X } from 'lucide-react';
import { DialogOverlay } from '@/components/ui/dialog';
import { useReturnFocus, type ReturnFocus } from '@/components/ui/return-focus';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMotionTier } from '@/hooks/use-motion-tier';
import { cn } from '@/lib/utils';
import { warnLog } from '@/lib/debug-config';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import type { GraphNode, TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import { panelView, peerNodeId, selectablePeers, type PanelView } from '@/lib/network-path/selection';
import { useRelayLookup, useSessionNetwork } from '@/lib/network-path/session-network';
import { listsRelays, relayAvailability } from '@/lib/network-path/relay-availability';
import type { RelayLookup } from '@/lib/ice-servers/relay-lookups';
import type { SessionNetwork } from '@/lib/network-path/store';
import type { NodeAct, NodeActs } from './graph/node-acts';
import { TopologyCanvas } from './graph/TopologyCanvas';
import { NetworkPathHeader } from './NetworkPathHeader';
import { PathPanel } from './panel/PathPanel';
import { usePathCommands } from './use-path-commands';
import { usePathNotice } from './use-path-notice';

export interface NetworkPathDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionCid: bigint | null;
  /** The peer whose chip opened it. */
  peerCid: bigint;
  /** Media when opened from a call, messaging from the chat. */
  initialClass: TrafficClass;
  /** Null where there is no agent to ask (a harness page): no map is fetched and no controls are offered. */
  agent: NetworkPathAgent | null;
}

function usePeerChoice(network: SessionNetwork, peerCid: bigint, open: boolean): [string | null, (id: string) => void] {
  const [chosen, setChosen] = useState<string | null>(null);
  const graph: TopologyGraph | null = network.graph;
  useEffect((): void => { if (open) setChosen(null); }, [open, peerCid]);
  if (graph === null) return [null, setChosen];
  const own: string | null = peerNodeId(graph, peerCid);
  const valid: string | null = chosen !== null && graph.nodes.has(chosen) ? chosen : null;
  return [valid ?? own ?? selectablePeers(graph)[0]?.id ?? null, setChosen];
}

/**
 * While the dialog is open and the agent lists no relay, asks the workspace once for this session's
 * relays, so the notice states its answer. Found live: "this window has not asked the workspace"
 * in every window that had not itself opened the connection (a follower tab, a phone, the agent's
 * own redial), because only PeerConnect and calls ever asked.
 */
function useAskForMissingRelays(agent: NetworkPathAgent | null, sessionCid: bigint | null, graph: TopologyGraph | null): void {
  const missing: boolean = graph !== null && !listsRelays(graph);
  useEffect((): void => {
    if (agent === null || sessionCid === null || !missing) return;
    agent.askRelays(sessionCid).catch((error: unknown): void => { warnLog('NetworkPath', 'the relay lookup could not be asked; the notice says why', error); });
  }, [agent, sessionCid, missing]);
}

const NO_CAPTIONS: ReadonlyMap<string, string> = new Map();

/** Here a peer's card chooses whose paths are shown, and every other card only says what it is. */
const showsAPeersPaths = (choosePeer: (id: string) => void): NodeActs => ({
  enterTo: 'select a peer',
  of: (n: GraphNode): NodeAct | null => (n.kind === 'peer' ? { hint: 'show this peer\'s paths', run: (): void => choosePeer(n.id) } : null),
});

function NoMap(): JSX.Element {
  return (
    <div className="grid place-items-center gap-[6px] p-[28px] text-center" data-testid="np-no-map">
      <span className="grid h-[44px] w-[44px] place-items-center rounded-[12px] bg-surface"><Route className="h-[18px] w-[18px]" aria-hidden="true" /></span>
      <b className="text-[14px] text-foreground">No network map yet</b>
      <p className="m-0 max-w-[420px] text-[13px] text-muted-foreground">
        Your Citadel agent hasn&apos;t reported its network graph. The chat header still says whether traffic goes direct or through a relay.
      </p>
    </div>
  );
}

export function NetworkPathDialog({ open, onOpenChange, sessionCid, peerCid, initialClass, agent }: NetworkPathDialogProps): JSX.Element {
  const phone: boolean = useIsMobile();
  const moving: boolean = useMotionTier() === 'full';
  const network: SessionNetwork = useSessionNetwork(sessionCid);
  const { graph, choices } = network;
  const [peerId, choosePeer] = usePeerChoice(network, peerCid, open);
  const [cls, setCls] = useState<TrafficClass>(initialClass);
  useEffect((): void => { if (open) setCls(initialClass); }, [open, initialClass]);
  useEffect((): (() => void) | undefined => (open && agent !== null && sessionCid !== null ? agent.follow(sessionCid) : undefined), [open, agent, sessionCid]);
  const acts: NodeActs = useMemo((): NodeActs => showsAPeersPaths(choosePeer), [choosePeer]);
  const { send, refusal, dismissRefusal } = usePathCommands(agent, sessionCid, graph);
  const focus: ReturnFocus = useReturnFocus(undefined);
  const notice: string | null = usePathNotice(graph, choices, peerId);
  const lookup: RelayLookup | null = useRelayLookup(sessionCid);
  useAskForMissingRelays(open ? agent : null, sessionCid, graph);
  const view: PanelView | null = graph === null || peerId === null ? null : panelView(graph, choices, peerId, cls);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogOverlay className="bg-black/45 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          data-testid="network-path-dialog" data-surface="float" aria-describedby={undefined}
          // Close takes the focus, as in the approved design: the canvas is a stop of its own, not where the dialog starts.
          onOpenAutoFocus={(event: Event): void => { event.preventDefault(); document.querySelector<HTMLElement>('[data-testid="np-close"]')?.focus(); }}
          onCloseAutoFocus={focus.onCloseAutoFocus}
          className={cn(
            'fixed z-overlay grid overflow-hidden border border-border bg-card text-foreground shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0',
            phone
              ? 'inset-x-0 bottom-0 max-h-[95dvh] grid-rows-[auto_auto_minmax(0,1fr)] rounded-t-[18px] data-[state=open]:slide-in-from-bottom-10'
              : 'left-1/2 top-1/2 h-[min(690px,calc(100dvh-36px))] w-[min(1160px,calc(100vw-36px))] -translate-x-1/2 -translate-y-1/2 grid-rows-[auto_minmax(0,1fr)] rounded-[16px] data-[state=open]:zoom-in-[0.985]',
          )}>
          {focus.noteOpener}
          {phone && <div className="mx-auto mt-[8px] h-[5px] w-[40px] rounded-[3px] bg-border" aria-hidden="true" />}
          <NetworkPathHeader timestamp={graph?.timestamp ?? null} seq={graph?.seq ?? null} phone={phone} moving={moving} />
          {graph === null || peerId === null ? <NoMap /> : (
            <div className={cn('grid min-h-0', phone ? 'grid-rows-[380px_auto] overflow-auto' : 'grid-cols-[minmax(0,1fr)_390px]')}>
              <div className="relative min-h-0">
                <TopologyCanvas graph={graph} cls={cls} chosenId={peerId} path={view?.inUse ?? null} phone={phone} moving={moving} acts={acts} captions={NO_CAPTIONS} scrolls="graph" />
                <div role="status" aria-live="polite" data-testid="np-notice"
                  className={cn('pointer-events-none absolute left-1/2 top-[10px] z-[6] flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-[8px] rounded-[10px] bg-foreground px-[12px] py-[7px] text-[12.5px] text-background shadow-lg transition-opacity duration-300',
                    notice === null ? 'opacity-0' : 'opacity-100')}>
                  {notice !== null && <><Route className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />{notice}</>}
                </div>
              </div>
              <PathPanel graph={graph} choices={choices} peerId={peerId} cls={cls} onPeer={choosePeer} onClass={setCls} send={send} refusal={refusal} onDismissRefusal={dismissRefusal} relays={relayAvailability(graph, lookup, Date.now())} />
            </div>
          )}
          <DialogPrimitive.Close asChild>
            <button type="button" aria-label="Close" data-testid="np-close"
              className={cn('absolute grid place-items-center rounded-[10px] border border-border bg-card hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                phone ? 'right-[14px] top-[19px] h-[44px] w-[44px]' : 'right-[14px] top-[12px] h-[32px] w-[32px]')}>
              <X className="h-[16px] w-[16px]" aria-hidden="true" />
            </button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
