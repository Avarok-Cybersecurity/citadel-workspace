/** Goes to a document's chat and asks the chat to open it there (lib/chat/recent/chat-open-request.ts). */
import { useCallback } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { appChatOpenRequests } from '@/lib/chat/recent/chat-open-request';
import type { ChatDestination } from '../chat-destination';

export function useOpenInChat(): (destination: ChatDestination) => void {
  const navigate: NavigateFunction = useNavigate();
  return useCallback((destination: ChatDestination): void => {
    appChatOpenRequests.ask(destination.request);
    void navigate(destination.href);
  }, [navigate]);
}
