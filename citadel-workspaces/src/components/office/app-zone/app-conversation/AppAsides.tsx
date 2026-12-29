/** The lists an app shows beside its conversation: work under way, open tasks. Words, no controls. */
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationAside } from '@/lib/citadel-apps/sdk/generated/ConversationAside';
import type { ConversationItem } from '@/lib/citadel-apps/sdk/generated/ConversationItem';
import type { ConversationLine } from '@/lib/citadel-apps/sdk/generated/ConversationLine';
import { saidLine } from './said-line';

export function AppAsides({ asides }: { asides: readonly ConversationAside[] }): JSX.Element {
  return (
    <div className="flex flex-col gap-[20px]" data-testid="app-conversation-asides">
      {asides.map((aside: ConversationAside, i: number): JSX.Element => (
        <section key={i} className="flex flex-col gap-[8px]" aria-label={visibleLine(aside.heading)}>
          <h3 className="text-xs font-semibold text-muted-foreground">{visibleLine(aside.heading)}</h3>
          {aside.items.length === 0 && <p className="text-sm text-muted-foreground">{visibleLine(aside.empty)}</p>}
          <ul className="flex list-none flex-col gap-[8px] p-0">
            {aside.items.map((item: ConversationItem, n: number): JSX.Element => (
              <li key={n} className="rounded-md border border-border bg-surface px-[12px] py-[8px] text-sm text-foreground [overflow-wrap:anywhere]">
                <p className="font-medium">{visibleLine(item.title)}</p>
                {item.lines.map((line: ConversationLine, l: number): JSX.Element => <p key={l} className="text-xs text-muted-foreground">{saidLine(line)}</p>)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
