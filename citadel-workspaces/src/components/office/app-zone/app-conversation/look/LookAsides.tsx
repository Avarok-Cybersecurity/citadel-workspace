/** The app's lists beside the notes or the tiles, in the "landscape" skin: a card each. */
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationAside } from '@/lib/citadel-apps/sdk/generated/ConversationAside';
import type { ConversationItem } from '@/lib/citadel-apps/sdk/generated/ConversationItem';
import type { ConversationLine } from '@/lib/citadel-apps/sdk/generated/ConversationLine';
import { saidLine } from '../said-line';
import { BotPicture } from './LookArt';

export function LookAsides({ asides }: { asides: readonly ConversationAside[] }): JSX.Element {
  return (
    <aside className="al-stack al-pane-work" data-testid="app-conversation-asides">
      {asides.map((aside: ConversationAside, i: number): JSX.Element => (
        <section key={i} className="al-glass al-pad" aria-label={visibleLine(aside.heading)}>
          <h2>{visibleLine(aside.heading)}</h2>
          {aside.items.length === 0 && <p className="al-sub" style={{ marginTop: 8 }}>{visibleLine(aside.empty)}</p>}
          {aside.items.map((item: ConversationItem, n: number): JSX.Element => (
            <div key={n} className="al-work">
              <span className="who">{item.bot != null && <BotPicture bot={item.bot} size={32} />}<bdi>{visibleLine(item.title)}</bdi></span>
              {item.lines.map((line: ConversationLine, l: number): JSX.Element => <span key={l} className={l === 0 ? undefined : 'al-sub'}>{saidLine(line)}</span>)}
            </div>
          ))}
        </section>
      ))}
    </aside>
  );
}
