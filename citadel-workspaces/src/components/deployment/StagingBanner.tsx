import type { JSX } from 'react';
import { readDeployment, type Deployment, type MetaSource } from '@/lib/deployment/page-meta';

export interface StagingBannerProps {
  /** Where the deployment is read from; the app passes `document`. */
  readonly page: MetaSource;
}

/**
 * "Staging", on every screen of the staging deployment and nowhere else.
 *
 * Staging looks exactly like production, so without this a tester can mistake one for the other
 * and act on real data (or report staging behaviour as production's). Persistent and not
 * dismissable: which deployment this is stays true for the whole visit. A small tab at the top
 * edge, click-through (`pointer-events-none`), so it never covers a control it sits over.
 */
export function StagingBanner({ page }: StagingBannerProps): JSX.Element | null {
  const deployment: Deployment | undefined = readDeployment(page);
  if (deployment !== 'staging') return null;
  return (
    <div
      role="status"
      data-testid="staging-banner"
      className="pointer-events-none fixed left-1/2 top-0 z-[100] -translate-x-1/2 rounded-b-md bg-warning px-[10px] py-[2px] text-[12px] font-semibold uppercase tracking-wider text-warning-foreground shadow"
    >
      Staging
    </div>
  );
}
