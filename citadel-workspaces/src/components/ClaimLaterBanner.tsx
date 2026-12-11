/**
 * The way back to "Initialize & Become Admin" once the prompt has been set aside.
 *
 * The prompt is suppressed for the tab when someone says they are joining a
 * workspace somebody else set up, or presses "Not now". For the person who
 * actually created it -- live, after a reload -- nothing on screen led back:
 * the sidebar said "An administrator adds the first one" in a workspace with no
 * administrator, and only a new tab would ask again. This offers the step while
 * the workspace is unclaimed, and can itself be set aside. It is a row of the page (workspace-notice.ts),
 * never laid over one.
 */
import { useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ClaimLaterBannerProps {
  /** Unclaimed, and this tab's prompt is set aside. */
  visible: boolean;
  onClaim: () => void;
}

export function ClaimLaterBanner({ visible, onClaim }: ClaimLaterBannerProps): JSX.Element | null {
  const [closed, setClosed] = useState<boolean>(false);
  if (!visible || closed) return null;
  return (
    <div role="region" aria-label="Workspace setup" data-testid="claim-later-banner" data-notice="" data-while-typing="away"
      className="flex w-full shrink-0 items-center gap-[10px] border-b border-warning/40 bg-card py-[4px] pl-[14px] pr-[6px] text-sm text-foreground">
      <ShieldCheck className="h-[18px] w-[18px] shrink-0 text-warning-emphasis" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        Nobody has claimed this workspace yet.<span className="max-md:sr-only"> If you created it, claim it with your claim code to become its owner.</span>
      </p>
      <Button type="button" size="sm" className="h-[36px] shrink-0 coarse:h-[44px]" onClick={onClaim} data-testid="claim-later-open">Claim it</Button>
      <Button type="button" size="icon" variant="ghost" className="h-[36px] w-[36px] shrink-0 coarse:h-[44px] coarse:w-[44px]" aria-label="Hide this" onClick={(): void => setClosed(true)}>
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
