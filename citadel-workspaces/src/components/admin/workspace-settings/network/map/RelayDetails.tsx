/** A relay: what it carries for this session, and, when it is one of the workspace's own TURN servers, that server's controls. */
import { useState } from 'react';
import type { WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import type { GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { workspaceTurnServerOf } from '@/lib/turn-servers/graph-node';
import type { TurnServersAnswer } from '@/lib/turn-servers/types';
import type { RowOpen } from '../TurnServerRow';
import { TurnServerItem } from '../TurnServerItem';
import type { TurnRows } from '../use-turn-rows';
import { CarriedList } from './CarriedList';

export function RelayDetails({ graph, relay, turn }: { graph: TopologyGraph; relay: GraphNode; turn: TurnRows | null }): JSX.Element {
  const [open, setOpen] = useState<RowOpen>('none');
  const answer: TurnServersAnswer | undefined = turn?.state.answer;
  const server: WorkspaceTurnServer | null = answer === undefined ? null : workspaceTurnServerOf(relay, answer.servers);
  return (
    <>
      <CarriedList graph={graph} hop={relay} />
      {turn !== null && answer !== undefined && server !== null && (
        <div className="overflow-hidden rounded-[12px] border border-border" data-testid="node-turn-server">
          <TurnServerItem server={server} limits={answer.limits} rows={turn} stacked onDetails={null} open={open} onOpen={setOpen} />
        </div>
      )}
      {relay.operator === 'workspace_host' && server === null && (
        <p className="m-0 text-[13px] text-muted-foreground">Change it under Your TURN servers, on this page.</p>
      )}
    </>
  );
}
