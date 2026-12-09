/**
 * The push control bound to this tab's session and this browser (lib/push/push-browser.ts).
 * Loaded only when the Notifications tab opens.
 */
import { useEffect, useState } from 'react';
import { connectionManager } from '@/lib/connection/service';
import { browserPushIO } from '@/lib/push/push-browser';
import type { StoredSession } from '@/types/session-types';
import { PushNotificationsSection } from './PushNotificationsSection';

export default function DevicePushSettings(): JSX.Element {
  const [cid, setCid] = useState<bigint | null>(null);
  useEffect(() => {
    let live: boolean = true;
    connectionManager.getTabSelectedSession().then(
      (session: StoredSession | null): void => { if (live) setCid(session?.cid ?? null); },
      (error: unknown): void => { console.error('[settings] the selected session could not be read', error); },
    );
    return (): void => { live = false; };
  }, []);
  return <PushNotificationsSection cid={cid} io={browserPushIO} />;
}
