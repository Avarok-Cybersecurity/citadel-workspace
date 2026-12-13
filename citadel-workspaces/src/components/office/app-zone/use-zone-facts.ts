/**
 * What a zone needs to know about its app, read through the page's zone environment. A read again
 * (every apps notice that changes installs, anyone's) hands back each install and the listing as
 * new objects; the ones equal to what is shown are kept as they were, because a running app is
 * mounted from them (use-placed-app.ts `useRuntimeMount`) and a new object closed and restarted it.
 */
import { useEffect, useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { AppsFailure, AppsResult } from '@/lib/workspace-service/apps-operations';
import { useDisabledForMe } from '@/lib/citadel-apps/disabled-for-me';
import { usePeerForMe } from '@/lib/citadel-apps/peer-for-me';
import type { AppZoneEnvironment } from './app-zone-environment';
import type { FactGap, ZoneFacts } from './zone-state';
import { sameValue } from '@/lib/same-value';

/** A request that was answered with a refusal is `unavailable`; one never answered, or unreadable, `failed`. */
const gapOf = (r: { ok: false; refusal: AppsFailure }): FactGap => (r.refusal === 'NoAnswer' || r.refusal === 'Malformed' ? 'failed' : 'unavailable');

/** `next`, with each install equal to one in `shown` replaced by that very object. */
function keptInstalls(shown: ZoneFacts['installs'], next: readonly AppInstall[]): readonly AppInstall[] {
  if (typeof shown === 'string') return next;
  return next.map((i: AppInstall): AppInstall => shown.find((s: AppInstall): boolean => s.id === i.id && sameValue(s, i)) ?? i);
}

const keptListing = (shown: ZoneFacts['listing'], next: ListedApp): ListedApp => (typeof shown !== 'string' && sameValue(shown, next) ? shown : next);

export function useZoneFacts(env: AppZoneEnvironment, appId: string): ZoneFacts {
  const [listing, setListing] = useState<ZoneFacts['listing']>('loading');
  const [installs, setInstalls] = useState<ZoneFacts['installs']>('loading');
  const disabledForMe: ReadonlySet<string> = useDisabledForMe();
  const peerForMe: ReturnType<typeof usePeerForMe> = usePeerForMe();

  useEffect(() => {
    let live: boolean = true;
    void env.data.listing(appId).then((r: AppsResult<ListedApp>) => {
      if (live) setListing((shown: ZoneFacts['listing']): ZoneFacts['listing'] => (r.ok ? keptListing(shown, r.value) : gapOf(r)));
    });
    void env.data.installs().then((r: AppsResult<AppInstall[]>) => {
      if (live) setInstalls((shown: ZoneFacts['installs']): ZoneFacts['installs'] => (r.ok ? keptInstalls(shown, r.value) : gapOf(r)));
    });
    return (): void => { live = false; };
  }, [env.data, appId]);

  return { listing, installs, me: env.me, nodeId: env.nodeId, ancestors: env.ancestors, disabledForMe, peerForMe, mayInstall: env.mayInstall };
}
