/**
 * Below a live call's header, only when its health readout finds a direction that has failed for a
 * while (steady-hints.ts): the plain-language reason, what this end can do -- "Fix audio", or
 * another microphone -- and the way to the details.
 *
 * It hangs over the top of what is below rather than pushing it down: a zero-height anchor in the
 * flow, the notice absolutely placed from it. Showing or hiding it moves nothing on the page.
 */
import { useState } from 'react';
import { AlertTriangle, Mic } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { HealthHint } from '@/lib/call/call-health-hints';

interface CallHealthNoticeProps {
  hints: HealthHint[];
  onFix: () => void;
  onDetails: () => void;
  /** The microphone list, drawn in the notice once "Choose microphone" is pressed. */
  renderChooser: () => JSX.Element;
}

export function CallHealthNotice({ hints, onFix, onDetails, renderChooser }: CallHealthNoticeProps): JSX.Element | null {
  const [choosing, setChoosing] = useState<boolean>(false);
  if (hints.length === 0) return null;
  const fixable: boolean = hints.some((hint: HealthHint): boolean => hint.remedy === 'fix-audio');
  const micChoice: boolean = hints.some((hint: HealthHint): boolean => hint.remedy === 'choose-microphone');
  return (
    <div className="relative h-0" data-testid="call-health-notice-anchor">
      {/* Opaque underneath, since it lies over the conversation; the warning tint on top. */}
      <div className="absolute inset-x-0 top-0 z-30 bg-background shadow-sm">
      <div role="status" data-testid="call-health-notice"
        className="flex flex-wrap items-center gap-2 border-b border-border bg-warning/10 px-3 py-2 text-sm text-foreground">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <p className="min-w-0 flex-1 basis-[16rem]">{hints[0].text}</p>
        <div className="flex shrink-0 flex-wrap gap-2">
          {micChoice && (
            <Button size="sm" variant="secondary" onClick={(): void => setChoosing(!choosing)} aria-expanded={choosing} data-testid="call-choose-microphone" className="h-[44px] rounded-full md:h-[32px]">
              <Mic className="mr-1.5 h-4 w-4" aria-hidden="true" />Choose microphone
            </Button>
          )}
          {fixable && (
            <Button size="sm" onClick={onFix} data-testid="call-fix-audio" className="h-[44px] rounded-full md:h-[32px]">Fix audio</Button>
          )}
          <Button size="sm" variant="ghost" onClick={onDetails} data-testid="call-health-details" className="h-[44px] rounded-full md:h-[32px]">Details</Button>
        </div>
        {micChoice && choosing && renderChooser()}
      </div>
      </div>
    </div>
  );
}
