/**
 * The place a mounted app has: its canvas, and over it the conversation it shows, if any. Under a
 * conversation the canvas cannot be seen, focused or read out, but keeps its size, so the app runs on.
 */
import { useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { AppConversation } from './AppConversation';

interface AppPlaceProps {
  host: RefObject<HTMLDivElement>;
  testId: string;
  conversation: ConversationStore;
  appName: string;
  className: string;
  /** The canvas host's own, where the author fixed its height (a zone). */
  style?: CSSProperties;
  /** Drawn over the canvas while the app starts. */
  children?: ReactNode;
}

export function AppPlace({ host, testId, conversation, appName, className, style, children }: AppPlaceProps): JSX.Element {
  const covered: boolean = useSyncExternalStore(conversation.subscribe, () => conversation.snapshot().face !== null);
  return (
    <div className={`relative ${className}`}>
      {/* In flow, not absolute: the surface makes its host `position: relative` to place the status over the canvas. */}
      <div ref={host} data-testid={testId} className={`h-full w-full ${covered ? 'invisible' : ''}`} style={style} />
      {children}
      <AppConversation store={conversation} appName={appName} />
    </div>
  );
}
