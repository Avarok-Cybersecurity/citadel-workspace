/**
 * A conversation an app shows, drawn by the page in the app's own place (`ui.conversation`). The
 * line above it is the page's and always there: it names the app and says this is not the
 * workspace's chat, so nothing an app writes here can pass for a colleague's message. What it
 * shows is in no chat list, no search and no unread count.
 */
import { useSyncExternalStore } from 'react';
import { AppWindow, MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ConversationShown, ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationLook } from '@/lib/citadel-apps/sdk/generated/ConversationLook';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';
import { AppCard } from './AppCard';
import { AppConversationView } from './AppConversationView';
import { LookPlace } from './look/LookPlace';
import { usePlaceWidth } from './use-place-width';

function Actions({ actions, act }: { actions: readonly DialogAction[]; act: (id: string) => void }): JSX.Element {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger aria-label="More" data-testid="app-conversation-more" className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-[calc(100vw-16px)]">
        {actions.map((a: DialogAction): JSX.Element => <DropdownMenuItem key={a.id} className="min-h-[44px]" onSelect={(): void => act(a.id)}>{visibleLine(a.label)}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Shown({ shown, store, appName }: { shown: ConversationShown & { face: NonNullable<ConversationShown['face']> }; store: ConversationStore; appName: string }): JSX.Element {
  const { place, width } = usePlaceWidth();
  const { face } = shown;
  /** A skin the page does not draw is the plain one: an app names a skin, it never brings one. */
  const dressed: ConversationLook | null = shown.look !== null && shown.look.skin === 'landscape' ? shown.look : null;
  const act = (id: string): void => store.act(id, null);
  return (
    <section ref={place} aria-label={`${appName}, not workspace chat`} data-testid="app-conversation-frame" className="absolute inset-0 flex min-w-0 flex-col bg-background">
      <header className="flex min-h-[44px] shrink-0 items-center gap-[10px] border-b border-border bg-surface pl-[16px] pr-[4px]">
        <AppWindow className="h-[16px] w-[16px] shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="min-w-0 flex-1 py-[6px] text-xs text-muted-foreground">
          <span className="font-semibold text-foreground" data-testid="app-conversation-name">{appName} · not workspace chat</span>
          {'view' in face && <>{' '}<span data-testid="app-conversation-audience">{visibleLine(face.view.audience)}</span></>}
        </p>
        {'view' in face && face.view.actions.length > 0 && <Actions actions={face.view.actions} act={act} />}
      </header>
      {dressed !== null && <LookPlace face={face} look={dressed} shown={shown} store={store} appName={appName} />}
      {dressed === null && ('card' in face
        ? <AppCard key={visibleLine(face.card.heading)} card={face.card} act={(id: string, text: string | null): void => store.act(id, text)} />
        : <AppConversationView view={face.view} shown={shown} store={store} width={width} appName={appName} />)}
    </section>
  );
}

/** Null while the app shows none: its canvas has the place. */
export function AppConversation({ store, appName }: { store: ConversationStore; appName: string }): JSX.Element | null {
  const shown: ConversationShown = useSyncExternalStore(store.subscribe, store.snapshot);
  return shown.face === null ? null : <Shown shown={{ ...shown, face: shown.face }} store={store} appName={appName} />;
}
