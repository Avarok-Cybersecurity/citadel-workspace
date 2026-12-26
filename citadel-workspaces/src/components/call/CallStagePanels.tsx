import { AlertCircle, Volume2 } from 'lucide-react';
import { TAP_TO_HEAR } from './after-refused-play';
import { callFailureDetail, type CallFailureDetail } from '@/lib/call/call-failure-detail';
import type { CallState } from '@/lib/call/call-state';

/**
 * The panels a call shows when it is not showing media: a failure, and the browser holding the
 * call's sound back. Ringing and connecting are the header's (CallHeaderStrip) since the call
 * moved into it.
 */
/** The media stage's name for assistive technology; the header carries the call's own. */
export function stageLabel(call: CallState, others: number): string {
  if (call.status === 'failed') return 'Call failed';
  return others === 1 ? 'Call video' : `Call video, ${others} people`;
}

/** The browser will not start the call's sound until the page is touched; any touch does it. */
export function TapToHearBanner(): JSX.Element {
  return (
    <p role="status" data-testid="call-tap-to-hear" className="mb-2 flex items-center gap-2 rounded-md bg-surface px-3 py-2 text-sm font-medium text-foreground">
      <Volume2 className="h-4 w-4 shrink-0 text-primary-accent" aria-hidden="true" />{TAP_TO_HEAR}
    </p>
  );
}

export function ErrorPanel({ title, detail, peerName }: { title: string; detail: string; peerName: string | null }): JSX.Element {
  const shown: CallFailureDetail = callFailureDetail(detail, peerName);
  return (
    // Assertive: a failure the user must act on.
    //
    // Which is why what it says has to be addressed to them. `detail` is
    // whatever the media transport threw, and a screen reader reads this out in
    // full: CI caught it announcing a nineteen-digit CID, the word "UdpMode",
    // and a parenthetical aimed at whoever wrote the retry policy.
    //
    // The raw text stays on the element rather than on screen, so support and
    // the specs can still read exactly what the transport said.
    <div
      className="flex items-center gap-3 rounded-md bg-surface p-4"
      role="alert"
      data-testid="call-error"
      data-raw-reason={shown.raw}
      data-reason-recognised={String(shown.recognised)}
    >
      <AlertCircle className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{shown.detail}</p>
      </div>
    </div>
  );
}

/**
 * The failure's words for the person, inside a RecoveryNotice (which announces it and offers Call
 * again). The raw transport text stays on the element, as on ErrorPanel, for support and specs.
 */
export function FailureDetail({ detail, peerName }: { detail: string; peerName: string | null }): JSX.Element {
  const shown: CallFailureDetail = callFailureDetail(detail, peerName);
  return (
    <p className="text-xs text-muted-foreground" data-testid="call-error" data-raw-reason={shown.raw} data-reason-recognised={String(shown.recognised)}>
      {shown.detail}
    </p>
  );
}
