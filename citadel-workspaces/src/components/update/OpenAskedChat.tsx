import { useEffect, useSyncExternalStore } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { chatToOpen } from '@/lib/chat/open-chat-at';

/** Goes to the chat the banner names: the banner stands above the router and cannot. */
export function OpenAskedChat(): null {
  const navigate: NavigateFunction = useNavigate();
  const path: string | null = useSyncExternalStore(chatToOpen.subscribe, chatToOpen.get);
  useEffect((): void => {
    if (path === null) return;
    chatToOpen.set(null);
    void navigate(path);
  }, [path, navigate]);
  return null;
}
