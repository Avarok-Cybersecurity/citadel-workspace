/**
 * "Updated to the latest version", for UPDATED_PILL_MS on the page an update reloaded into, and only
 * when it really is a newer build (lib/pwa/updated-mark.ts). The same pill as the agent's
 * "Connected", under the header.
 */
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { BUILD_SEQ } from '@/lib/multi-instance/build-identity';
import { takeUpdatedFrom, UPDATED_PILL_MS } from '@/lib/pwa/updated-mark';
import { PillPlace } from '@/components/connection/PillPlace';

export const UPDATED_COPY: string = 'Updated to the latest version';

/** Read once per page load: the mark is taken (removed) by the read. */
let updatedHere: boolean | null = null;
function thisPageWasUpdated(): boolean {
  updatedHere ??= takeUpdatedFrom(browserSessionStorage(), BUILD_SEQ);
  return updatedHere;
}

export function UpdatedPill(): JSX.Element | null {
  const [shown, setShown] = useState<boolean>(thisPageWasUpdated);
  useEffect(() => {
    if (!shown) return;
    const hide: ReturnType<typeof setTimeout> = setTimeout((): void => setShown(false), UPDATED_PILL_MS);
    return (): void => clearTimeout(hide);
  }, [shown]);
  if (!shown) return null;
  return (
    <PillPlace>
      <div role="status" aria-live="polite" data-testid="updated-pill"
        className={`flex h-[34px] items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card px-4 text-[13px] font-medium text-foreground shadow-lg max-sm:h-[36px] max-sm:text-[14px]`}>
        <Check className="h-4 w-4 shrink-0 text-success-emphasis" aria-hidden="true" />
        <span>{UPDATED_COPY}</span>
      </div>
    </PillPlace>
  );
}
