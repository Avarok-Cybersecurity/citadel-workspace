/**
* "Direct", "Relayed" or "Reconnecting…", beside the peer's status in the chat header.
 *
 * A connection is usable from the moment it is delivered, over the server
 * relay, and may go direct later; this says which it is now. It is information
 * only: nothing waits for "Direct".
 */
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { chatPathLabel, type ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import type { PeerPathReport } from '@/types/ice-servers';
import type { SupervisorPhase } from '@/types/agent-supervisor';
import { Route, Zap } from 'lucide-react';

const PILL: string = 'rounded-full px-1.5 font-medium';

interface ConnectionPathLabelProps {
  route: PeerPathReport | null;
  supervisor: SupervisorPhase | null;
  /** On a phone's one-line status: an icon, its words for assistive tech and in the tooltip. */
  compact: boolean;
}

export function ConnectionPathLabel({ route, supervisor, compact }: ConnectionPathLabelProps): JSX.Element | null {
  const label: ChatPathLabel | null = chatPathLabel(route, supervisor);
  if (label === null) return null;
  const tone: string = label.direct ? 'bg-success/20 text-success-emphasis' : 'bg-surface text-muted-foreground';
  const Icon: typeof Zap = label.direct ? Zap : Route;
  const pill: JSX.Element = compact ? (
    <span className={`inline-flex h-[16px] w-[16px] items-center justify-center rounded-full ${tone}`} data-testid="chat-connection-path" data-direct={label.direct} title={label.text}>
      <Icon className="h-[10px] w-[10px]" aria-hidden="true" />
      <span className="sr-only">{label.text}</span>
    </span>
  ) : (
    <span className={`${PILL} ${tone}`} data-testid="chat-connection-path" data-direct={label.direct}>
      {label.text}
    </span>
  );
  if (label.tooltip === null) return pill;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        {/* A button so the explanation is reachable by keyboard, not only on hover. It does nothing else. */}
        <TooltipTrigger asChild>
          <button type="button" aria-label={`${label.text}: ${label.tooltip}`} className={`${compact ? 'tap-target inline-flex items-center justify-center ' : ''}cursor-help rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
            {pill}
          </button>
        </TooltipTrigger>
        <TooltipContent>{label.tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
