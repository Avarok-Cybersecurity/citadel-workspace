/**
 * Below a live call's header, only when its health readout finds a direction that fails: the
 * plain-language reason, "Fix audio" where this end can act, and the way to the details.
 */
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { HealthHint } from '@/lib/call/call-health-hints';

interface CallHealthNoticeProps {
  hints: HealthHint[];
  onFix: () => void;
  onDetails: () => void;
}

export function CallHealthNotice({ hints, onFix, onDetails }: CallHealthNoticeProps): JSX.Element | null {
  if (hints.length === 0) return null;
  const fixable: boolean = hints.some((hint: HealthHint): boolean => hint.fixable);
  return (
    <div role="status" data-testid="call-health-notice"
      className="flex flex-wrap items-center gap-2 border-b border-border bg-warning/10 px-3 py-2 text-sm text-foreground">
      <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-[16rem]">{hints[0].text}</p>
      <div className="flex shrink-0 gap-2">
        {fixable && (
          <Button size="sm" onClick={onFix} data-testid="call-fix-audio" className="h-[44px] rounded-full md:h-[32px]">Fix audio</Button>
        )}
        <Button size="sm" variant="ghost" onClick={onDetails} data-testid="call-health-details" className="h-[44px] rounded-full md:h-[32px]">Details</Button>
      </div>
    </div>
  );
}
