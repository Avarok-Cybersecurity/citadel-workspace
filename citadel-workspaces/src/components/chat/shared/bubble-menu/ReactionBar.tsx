/**
 * The reaction bar at the top of a bubble's menu: this device's most used emojis, and "+" for
 * the rest. A chip of its own, floating above the action list, so it reads as a different kind
 * of choice from the actions under it.
 *
 * Every emoji is a menu item, so arrow keys reach them like the actions; choosing one reacts and
 * closes the menu. "+" keeps the menu open and unfolds the whole set beneath the bar.
 */
import { Plus } from 'lucide-react';
import { ContextMenuItem } from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import { REACTION_EMOJIS } from '@/lib/reactions/reaction-emojis';
import type { ReactionBinding } from '../reactions/reaction-binding';

interface ReactionBarProps {
  binding: ReactionBinding;
  expanded: boolean;
  onExpand: () => void;
}

/** 44px, in px: the root font is 14px here, so h-11 would be 38.5px. */
const EMOJI_ITEM: string = 'h-[44px] w-[44px] shrink-0 justify-center rounded-full p-0 text-xl leading-none focus:bg-accent data-[highlighted]:bg-accent';

function EmojiItem({ emoji, mine, onReact, testId }: { emoji: string; mine: boolean; onReact: (emoji: string) => void; testId: string }): JSX.Element {
  return (
    <ContextMenuItem
      onSelect={(): void => onReact(emoji)}
      aria-label={mine ? `Remove your ${emoji} reaction` : `React with ${emoji}`}
      data-testid={testId}
      data-emoji={emoji}
      className={cn(EMOJI_ITEM, mine && 'bg-primary/20 ring-1 ring-primary/60')}
    >
      <span aria-hidden="true">{emoji}</span>
    </ContextMenuItem>
  );
}

export function ReactionBar({ binding, expanded, onExpand }: ReactionBarProps): JSX.Element {
  const mine = (emoji: string): boolean => binding.chips.some((c) => c.emoji === emoji && c.mine);
  return (
    <div data-surface="float-pill" className="rounded-3xl border border-border bg-popover p-1 text-popover-foreground shadow-lg" data-testid="reaction-bar">
      <div role="group" aria-label="React" className="flex items-center gap-0.5">
        {binding.frequent.map((emoji: string): JSX.Element => (
          <EmojiItem key={emoji} emoji={emoji} mine={mine(emoji)} onReact={binding.onReact} testId="reaction-frequent" />
        ))}
        <ContextMenuItem
          onSelect={(event: Event): void => { event.preventDefault(); onExpand(); }}
          aria-label="More reactions"
          aria-expanded={expanded}
          data-testid="reaction-more"
          className={cn(EMOJI_ITEM, 'text-muted-foreground')}
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
        </ContextMenuItem>
      </div>
      {expanded && (
        <div role="group" aria-label="All reactions" className="mt-1 grid max-h-[40vh] grid-cols-5 gap-0.5 overflow-y-auto border-t border-border pt-1" data-testid="reaction-picker">
          {REACTION_EMOJIS.map((emoji: string): JSX.Element => (
            <EmojiItem key={emoji} emoji={emoji} mine={mine(emoji)} onReact={binding.onReact} testId="reaction-pick" />
          ))}
        </div>
      )}
    </div>
  );
}
