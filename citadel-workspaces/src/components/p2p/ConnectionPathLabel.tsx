/**
 * "Direct", "Relayed" or "Reconnecting…" on the chat header's status line: quiet text after a
 * 13px icon, amber only while the agent brings the link back. A phone shows it in the chat's
 * details sheet instead (ChatDetailsSheet), with its explanation written out.
 *
 * A connection is usable from the moment it is delivered, over the server
 * relay, and may go direct later; this says which it is now. It is information
 * only: nothing waits for "Direct".
 */
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { ChatPathKind, ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { Activity, HeartHandshake, RotateCw, Route, Unplug, Zap } from 'lucide-react';

const ICON: Readonly<Record<ChatPathKind, typeof Zap>> = { direct: Zap, relayed: Route, reconnecting: RotateCw, measuring: Activity, idle: Unplug };

export function PathWords({ label }: { label: ChatPathLabel }): JSX.Element {
  const Icon: typeof Zap = label.volunteer === true ? HeartHandshake : ICON[label.kind];
  return (
    <span className={`inline-flex min-w-0 items-center gap-[5px] ${label.kind === 'reconnecting' ? 'text-warning-emphasis' : 'text-muted-foreground'}`}
      data-testid="chat-connection-path" data-direct={label.kind === 'direct'} data-kind={label.kind} data-volunteer={label.volunteer === true}>
      <Icon className={`h-[13px] w-[13px] shrink-0 ${label.volunteer === true ? 'text-success-emphasis' : ''}`} aria-hidden="true" />
      <span className="min-w-0 truncate">{label.text}</span>
    </span>
  );
}

// Capped so a long volunteer's name truncates rather than pushing the status line's other items along; the tooltip says it whole.
const CHIP: string = 'inline-flex min-w-0 max-w-[240px] items-center rounded-full border px-[7px] py-[1px] hover:border-primary-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * With `onOpenPath`, the label is the chip that opens the network path dialog (dashed while
 * relayed), and still explains itself on hover and focus; without it, it only explains.
 */
export function ConnectionPathLabel({ label, onOpenPath }: { label: ChatPathLabel; onOpenPath?: () => void }): JSX.Element {
  const words: JSX.Element = <PathWords label={label} />;
  if (label.tooltip === null && onOpenPath === undefined) return words;
  const spoken: string = label.tooltip === null ? label.text : `${label.text}: ${label.tooltip}`;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        {/* A button so the explanation is reachable by keyboard, not only on hover. */}
        <TooltipTrigger asChild>
          {onOpenPath === undefined ? (
            <button type="button" aria-label={spoken} className="inline-flex cursor-help items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {words}
            </button>
          ) : (
            <button type="button" aria-label={`${spoken}. Show the network path`} aria-haspopup="dialog" onClick={onOpenPath} data-testid="chat-path-chip"
              className={`${CHIP} ${label.kind === 'direct' ? 'border-border' : 'border-dashed border-border'}`}>
              {words}
            </button>
          )}
        </TooltipTrigger>
        <TooltipContent>{label.tooltip ?? 'Show the network path'}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
