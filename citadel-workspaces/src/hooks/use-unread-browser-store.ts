import { useSyncExternalStore } from 'react';
import { OFFER_AFTER_FAILURES, unreadBrowserStore } from '@/lib/mobile-onboarding/unread-browser-store';

/** Whether the person is asked to choose (lib/mobile-onboarding/unread-browser-store.ts). */
export function useUnreadBrowserStore(): boolean {
  return useSyncExternalStore(unreadBrowserStore.subscribe, (): boolean => unreadBrowserStore.failures() >= OFFER_AFTER_FAILURES);
}
