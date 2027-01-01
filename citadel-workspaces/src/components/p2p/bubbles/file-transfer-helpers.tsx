import { Trace } from '@/components/loading/Trace';
import { File, Download, X, Check, Clock, AlertCircle, Ban } from 'lucide-react';

export interface StatusContent {
  icon: React.ReactNode;
  text: string;
  showCancel?: boolean;
  showAcceptDecline?: boolean;
  showProgress?: boolean;
  clickable?: boolean;
}

// Re-exported, not reimplemented. This copy used toFixed(1) while the transfer
// lifecycle's used toFixed(2), so a bubble and the progress line beside it
// showed the same file at two different sizes.
export { formatBytes } from '@/lib/format-bytes';

/**
 * An icon's colour on the sender's own bubble is the bubble's foreground: the state
 * colours (accent, warning) measured 1.09-2.69:1 on bg-primary (UX review).
 */
function iconTone(isOwn: boolean, stateColour: string): string {
  return isOwn ? 'text-primary-foreground' : stateColour;
}

/**
 * Returns the status icon, text, and action flags for a given transfer state.
 *
 * `progress` is the transfer's percentage. A transfer under way with none yet has moved no bytes
 * the agent has reported: it is starting (the offer's answer reaching the sender, the first group
 * on its way), and says so rather than showing a bar stuck at 0%.
 */
export function getStatusContent(state: string, isOwn: boolean, reason: string | undefined, resuming: boolean, progress: number): StatusContent {
  // Picked up again after a reload (lib/file-transfer/reload-recovery.ts): the
  // application is finishing it; nobody has anything to do but wait. One still moving in the
  // agent goes on; a queued one goes from its first byte, so it says why its progress is back at 0.
  if (resuming) {
    return {
      icon: <Trace className={`h-4 w-4 ${iconTone(isOwn, 'text-primary-accent')}`} label={null} />,
      text: state === 'queued' ? 'Starting again…' : 'Resuming…',
      showProgress: state === 'transferring',
      showCancel: isOwn
    };
  }
  switch (state) {
    case 'pending':
      if (isOwn) {
        return {
          icon: <Clock className={`h-4 w-4 ${iconTone(isOwn, 'text-warning-emphasis')}`} />,
          text: 'Waiting for acceptance...',
          showCancel: true
        };
      }
      return {
        icon: <Download className={`h-4 w-4 ${iconTone(isOwn, 'text-primary-accent')}`} />,
        text: 'wants to send you a file',
        showAcceptDecline: true
      };

    case 'preparing':
      // Only the sender has this state: the file is going to their agent first.
      return {
        icon: <Trace className={`h-4 w-4 ${iconTone(isOwn, 'text-primary-accent')}`} label={null} />,
        text: 'Preparing to send...',
        showProgress: true,
        showCancel: true
      };

    case 'queued':
      // Only the sender holds a send; the recipient has not been told of it yet.
      return {
        icon: <Clock className={`h-4 w-4 ${iconTone(isOwn, 'text-warning-emphasis')}`} />,
        text: reason ?? 'Will send when they are online',
        showCancel: true
      };

    case 'transferring':
      if (progress <= 0) {
        return {
          icon: <Trace className={`h-4 w-4 ${iconTone(isOwn, 'text-primary-accent')}`} label={null} />,
          text: isOwn ? 'Starting to send…' : 'Starting download…'
        };
      }
      return {
        icon: <Download className={`h-4 w-4 ${iconTone(isOwn, 'text-primary-accent')} animate-pulse`} />,
        text: isOwn ? 'Sending...' : 'Downloading...',
        showProgress: true
      };

    case 'complete':
      if (isOwn) {
        return {
          icon: <Check className={`h-4 w-4 ${iconTone(isOwn, 'text-success-emphasis')}`} />,
          text: 'Sent successfully'
        };
      }
      return {
        icon: <Check className={`h-4 w-4 ${iconTone(isOwn, 'text-success-emphasis')}`} />,
        text: 'Downloaded',
        clickable: true
      };

    case 'declined':
      if (isOwn) {
        return {
          icon: <X className={`h-4 w-4 ${iconTone(isOwn, 'text-destructive')}`} />,
          text: 'Transfer declined'
        };
      }
      return {
        icon: <X className={`h-4 w-4 ${iconTone(isOwn, 'text-muted-foreground')}`} />,
        text: 'You declined this file'
      };

    case 'cancelled':
      if (isOwn) {
        return {
          icon: <Ban className={`h-4 w-4 ${iconTone(isOwn, 'text-muted-foreground')}`} />,
          text: 'Transfer cancelled'
        };
      }
      return {
        icon: <AlertCircle className={`h-4 w-4 ${iconTone(isOwn, 'text-warning-emphasis')}`} />,
        text: 'Sender cancelled transfer'
      };

    case 'expired':
      return {
        icon: <Clock className={`h-4 w-4 ${iconTone(isOwn, 'text-warning-emphasis')}`} />,
        text: reason || 'Request expired'
      };

    case 'error':
      return {
        icon: <AlertCircle className={`h-4 w-4 ${iconTone(isOwn, 'text-destructive')}`} />,
        text: reason ? `Transfer failed: ${reason}` : 'Transfer failed'
      };

    default:
      return {
        icon: <File className="h-4 w-4" />,
        text: 'Unknown state'
      };
  }
}
