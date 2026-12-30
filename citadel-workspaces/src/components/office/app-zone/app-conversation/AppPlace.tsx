/**
 * The place a mounted app has: its canvas, and over it the conversation it shows, if any. Under a
 * conversation the canvas cannot be seen, focused or read out, but keeps its size, so the app runs on.
 * Until the app has drawn, a skeleton lies over it; while the app's session waits for this person's
 * Citadel identity, the workspace's own panel does, over whatever the app shows.
 */
import { lazy, Suspense, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import type { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import type { IdentityGate } from '@/lib/citadel-apps/runtime/identity-gate';
import { AppSkeleton, AppStarting, type HostShows } from '../app-loading';
import { useAppRun } from '../boundary/app-failure';
import { AppConversation } from './AppConversation';

const AppIdentityPanel: React.LazyExoticComponent<typeof import('../AppIdentityPanel').default> = lazy(() => import('../AppIdentityPanel'));

interface AppPlaceProps {
  host: RefObject<HTMLDivElement>;
  testId: string;
  conversation: ConversationStore;
  identity: IdentityGate;
  shows: HostShows;
  appName: string;
  className: string;
  /** The canvas host's own, where the author fixed its height (a zone). */
  style?: CSSProperties;
}

export function AppPlace({ host, testId, conversation, identity, shows, appName, className, style }: AppPlaceProps): JSX.Element {
  const talks: boolean = useSyncExternalStore(conversation.subscribe, () => conversation.snapshot().face !== null);
  const locked: boolean = useSyncExternalStore(identity.subscribe, () => identity.snapshot() !== 'open');
  const { restart } = useAppRun();
  return (
    <div className={`relative ${className}`}>
      {/* In flow, not absolute: the surface makes its host `position: relative` to place the status over the canvas. */}
      <div ref={host} data-testid={testId} className={`h-full w-full ${talks || locked ? 'invisible' : ''}`} style={style} />
      <AppStarting name={appName} shows={shows} covered={talks || locked} onRetry={restart} />
      <div className={locked ? 'invisible' : 'contents'}><AppConversation store={conversation} appName={appName} /></div>
      {locked && (
        <Suspense fallback={<AppSkeleton label={`Loading ${appName}…`} onRetry={restart} />}>
          <AppIdentityPanel gate={identity} appName={appName} />
        </Suspense>
      )}
    </div>
  );
}
