/**
 * A page's apps data, read again when the apps notices say it changed (zone-data.ts
 * `changesInstalls`): an install made, changed or removed anywhere in this tab, or by another
 * member. One notice is narrower: `PeerAnswersChanged` arrives when this member answered an app's
 * direct-connection questions in another window. Only the tab's copy of the answers is read again
 * then (peer-for-me.ts), and the page's data is kept: a zone waiting on the answers starts, and a
 * running app is not handed a new install object, which would restart it and leave its topics.
 */
import { useCallback, useEffect, useState } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import type { AppsTransport } from '@/lib/workspace-service/apps-operations';
import type { AppZoneEnvironment } from './app-zone-environment';
import { changesAnswers, changesInstalls, zoneDataFrom } from './zone-data';

export interface ZoneData {
  data: AppZoneEnvironment['data'];
  reload: () => void;
}

export function useZoneData(transport: AppsTransport): ZoneData {
  const [data, setData] = useState<AppZoneEnvironment['data']>(() => zoneDataFrom(transport));
  useEffect(() => eventEmitter.on('workspace:apps', (event: { answer: unknown } | undefined): void => {
    if (event === undefined) return;
    if (changesInstalls(event.answer)) setData(zoneDataFrom(transport));
    else if (changesAnswers(event.answer)) void zoneDataFrom(transport).installs();
  }), [transport]);
  const reload: () => void = useCallback((): void => setData(zoneDataFrom(transport)), [transport]);
  return { data, reload };
}
