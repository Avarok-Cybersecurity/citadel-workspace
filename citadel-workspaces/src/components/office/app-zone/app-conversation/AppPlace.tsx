/**
 * The place a mounted app has: its canvas, and over it the conversation or the field of text it shows, if any. Under
 * either the canvas cannot be seen, focused or read out, but keeps its size, so the app runs on.
 * Until the app has drawn, a skeleton lies over it; while the app's session waits for this person's
 * Citadel identity, the workspace's own panel does, over whatever the app shows.
 */
import { lazy, Suspense, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import type { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import type { TextStore } from '@/lib/citadel-apps/text/text-store';
import type { IdentityGate } from '@/lib/citadel-apps/runtime/identity-gate';
import { AppSkeleton, AppStarting, type HostShows } from '../app-loading';
import { useAppRun } from '../boundary/app-failure';
import { AppConversation } from './AppConversation';

const AppIdentityPanel: React.LazyExoticComponent<typeof import('../AppIdentityPanel').default> = lazy(() => import('../AppIdentityPanel'));
const AppText: React.LazyExoticComponent<typeof import('../app-text/AppText').default> = lazy(() => import('../app-text/AppText'));

interface AppPlaceProps {
  host: RefObject<HTMLDivElement>;
  testId: string;
  conversation: ConversationStore;
  text: TextStore;
  /** `alone`: what is written is the member's own file, and the app shows it to nobody. `card`: there is room for the text only. */
  textIn: 'place' | 'alone' | 'card';
  identity: IdentityGate;
  shows: HostShows;
  appName: string;
  className: string;
  /** The canvas host's own, where the author fixed its height (a zone). */
  style?: CSSProperties;
}

export function AppPlace({ host, testId, conversation, text, textIn, identity, shows, appName, className, style }: AppPlaceProps): JSX.Element {
  const talks: boolean = useSyncExternalStore(conversation.subscribe, () => conversation.snapshot().face !== null);
  const writes: boolean = useSyncExternalStore(text.subscribe, () => text.snapshot().field !== null);
  const locked: boolean = useSyncExternalStore(identity.subscribe, () => identity.snapshot() !== 'open');
  const { restart } = useAppRun();
  return (
    <div className={`relative ${className}`}>
      {/* In flow, not absolute: the surface makes its host `position: relative` to place the status over the canvas. */}
      <div ref={host} data-testid={testId} className={`h-full w-full ${talks || writes || locked ? 'invisible' : ''}`} style={style} />
      <AppStarting name={appName} shows={shows} covered={talks || writes || locked} onRetry={restart} />
      <div className={locked ? 'invisible' : 'contents'}>
        <AppConversation store={conversation} appName={appName} />
        {writes && <Suspense fallback={<AppSkeleton label={`Loading ${appName}…`} onRetry={restart} />}><AppText store={text} within={textIn} /></Suspense>}
      </div>
      {locked && (
        <Suspense fallback={<AppSkeleton label={`Loading ${appName}…`} onRetry={restart} />}>
          <AppIdentityPanel gate={identity} appName={appName} />
        </Suspense>
      )}
    </div>
  );
}
