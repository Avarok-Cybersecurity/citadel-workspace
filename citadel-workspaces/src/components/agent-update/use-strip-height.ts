import type { RefObject } from 'react';
import { usePublishedHeight } from '@/hooks/use-published-height';

/**
 * Publishes the agent strip's height as `--agent-strip-height` while it shows. The strip is fixed
 * and takes no space, so what lies under it adds this, as it does for the offline banner.
 */
export function useStripHeight(ref: RefObject<HTMLElement>, showing: boolean): void {
  usePublishedHeight(ref, showing, '--agent-strip-height');
}
