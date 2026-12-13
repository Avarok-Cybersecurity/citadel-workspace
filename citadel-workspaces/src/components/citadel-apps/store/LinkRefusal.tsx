/**
 * An app link that names nothing this person can see, or that could not be looked up: said once,
 * with a way back to every app and the words to send an admin.
 */
import type { AppLink } from '@/lib/citadel-apps/app-link';
import { appLinkUrl } from '@/lib/citadel-apps/app-link';
import type { AppsFailure } from '@/lib/workspace-service/apps-operations';
import { NOT_AVAILABLE_COPY, refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import { adminAskAbout, managersLine } from '@/lib/citadel-apps/refused-install';
import { AppsRefusalNotice } from '../marketplace/AppsRefusalNotice';
import type { LinkedApp } from '../marketplace/use-linked-app';
import type { MarketplaceViewer } from '../marketplace/marketplace-types';

interface LinkRefusalProps {
  link: AppLink;
  linked: Extract<LinkedApp, { kind: 'unavailable' } | { kind: 'unreachable' }>;
  viewer: MarketplaceViewer;
  manages: boolean;
  back: () => void;
}

export function LinkRefusal({ link, linked, viewer, manages, back }: LinkRefusalProps): JSX.Element {
  const copy: string = linked.kind === 'unreachable' ? refusalCopy(linked.failure) : NOT_AVAILABLE_COPY;
  const refusal: AppsFailure = linked.kind === 'unreachable' ? linked.failure : 'Unavailable';
  return (
    <AppsRefusalNotice
      testId={`apps-link-${linked.kind}`} message={copy} forManagers={managersLine(refusal, manages)}
      surface={linked.kind === 'unreachable' ? 'apps.listing-unreachable' : 'apps.Unavailable'}
      binding={{
        retry: linked.kind === 'unreachable' ? linked.retry : async (): Promise<void> => back(),
        focus: back, dismiss: back,
        askAbout: adminAskAbout({
          appName: link.appId, version: link.version ?? 'its latest version',
          where: (link.nodeId === null ? null : viewer.nodeName(link.nodeId)) ?? 'this workspace', link: appLinkUrl(viewer.origin, link), copy,
        }),
      }}
    />
  );
}
