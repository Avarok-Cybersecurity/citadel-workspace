import { useSyncExternalStore } from 'react';
import { unreadBrowserStore } from '@/lib/mobile-onboarding/unread-browser-store';

/**
 * Whether the page is not connected although the installed agent answered, because this browser's
 * own store cannot be read. From the first such attempt on, so that nothing meanwhile says that
 * agent is missing; the page goes on trying, and its notice comes once that keeps failing.
 */
export function useUnreadBrowserStore(): boolean {
  return useSyncExternalStore(unreadBrowserStore.subscribe, (): boolean => unreadBrowserStore.failures() > 0);
}
