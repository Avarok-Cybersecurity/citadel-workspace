/**
 * This browser's notification permission for a component, read again whenever the window comes
 * back to the front, and whenever any window answers the question (answer-store.ts): a member who
 * allows notifications in the browser's site settings, then returns, sees the control change
 * without reloading.
 */
import { useCallback, useEffect, useState } from 'react';
import type { OsPermission } from '@/lib/notification-service/os-decision';
import { readOsPermission } from '@/lib/notification-service/os-permission';
import { turnOnNotifications, type TurnedOn } from '@/lib/notification-ask/turn-on';
import { askRecord } from '@/lib/notification-ask/answer-store';

export interface OsPermissionState {
  readonly permission: OsPermission;
  /** Call from a click handler only (turn-on.ts). */
  readonly ask: () => Promise<TurnedOn>;
}

export function useOsPermission(): OsPermissionState {
  const [permission, setPermission] = useState<OsPermission>(readOsPermission);
  useEffect(() => {
    const reread: () => void = (): void => setPermission(readOsPermission());
    window.addEventListener('focus', reread);
    document.addEventListener('visibilitychange', reread);
    const unfollow: () => void = askRecord.subscribe(reread);
    return (): void => {
      window.removeEventListener('focus', reread);
      document.removeEventListener('visibilitychange', reread);
      unfollow();
    };
  }, []);
  const ask: () => Promise<TurnedOn> = useCallback(async (): Promise<TurnedOn> => {
    const turned: TurnedOn = await turnOnNotifications();
    setPermission(turned.permission);
    return turned;
  }, []);
  return { permission, ask };
}
