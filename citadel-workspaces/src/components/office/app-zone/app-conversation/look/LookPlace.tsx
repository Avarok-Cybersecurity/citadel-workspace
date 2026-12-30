/**
 * An app's place dressed in the "landscape" skin (ABI minor 3): the page's drawn landscape, the
 * app's title, its sections as one floating pill, and its face on frosted cards. The page's line
 * above it (AppConversation.tsx) is not part of this and no look can change or cover it.
 */
import './look-tokens.css';
import './look-parts.css';
import type { ConversationShown, ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationFace } from '@/lib/citadel-apps/sdk/generated/ConversationFace';
import type { ConversationLook } from '@/lib/citadel-apps/sdk/generated/ConversationLook';
import type { ConversationSection } from '@/lib/citadel-apps/sdk/generated/ConversationSection';
import { Landscape, LookIcon } from './LookArt';
import { LookCard } from './LookCard';
import { LookSkeleton } from './LookSkeleton';
import { LookTalk } from './LookTalk';
import { LookTiles } from './LookTiles';

interface LookPlaceProps { face: ConversationFace; look: ConversationLook; shown: ConversationShown; store: ConversationStore; appName: string }

export function LookPlace({ face, look, shown, store, appName }: LookPlaceProps): JSX.Element {
  const act = (id: string): void => store.act(id, null);
  const railed: boolean = look.sections.length > 0;
  return (
    <div className="app-look" data-testid="app-look" data-skin={look.skin} data-rail={railed ? 'yes' : 'no'}>
      <Landscape />
      {railed && (
        <nav className="al-rail al-glass al-blur" aria-label={`Parts of ${appName}`} data-testid="app-look-rail">
          {look.sections.map((s: ConversationSection): JSX.Element => (
            <button key={s.id} type="button" title={visibleLine(s.label)} aria-current={s.id === look.section ? 'page' : undefined} onClick={(): void => { if (s.id !== look.section) act(s.id); }}>
              <LookIcon name={s.icon} /><span>{visibleLine(s.label)}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="al-scroll" data-testid="app-look-scroll">
        {look.title !== '' && (
          <header className="al-head">
            <h1 data-testid="app-look-title">{visibleLine(look.title)}</h1>
            {look.subtitle !== '' && <p>{visibleLine(look.subtitle)}</p>}
          </header>
        )}
        {'card' in face && <LookCard key={visibleLine(face.card.heading)} card={face.card} welcome={!railed && face.card.guide != null} act={(id: string, text: string | null): void => store.act(id, text)} />}
        {'view' in face && look.loading && <LookSkeleton layout={look.layout} />}
        {'view' in face && !look.loading && look.layout === 'tiles' && <LookTiles view={face.view} add={look.add} act={act} />}
        {'view' in face && !look.loading && look.layout === 'notes' && <LookTalk view={face.view} shown={shown} store={store} add={look.add} appName={appName} />}
      </div>
    </div>
  );
}
