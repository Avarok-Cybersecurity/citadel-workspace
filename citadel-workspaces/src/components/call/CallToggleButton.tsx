/**
 * One call toggle (mic, camera, screen share): a fixed name, its state in aria-pressed.
 *
 * Moved out of CallControls when the controls moved into the conversation header, so the header's
 * row, the phone's tray and the navigated-away strip all draw the same control.
 */
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import type { Mic } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Header controls: 36px on a desktop, 44px on a phone (px, not rem: rems shrink at the 14px root). */
export const CALL_BUTTON_SIZE: Readonly<Record<'desktop' | 'phone', string>> = {
  desktop: 'h-[36px] w-[36px]',
  phone: 'h-[44px] w-[44px]',
};

export interface CallToggleButtonProps {
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  /**
   * Why it is unavailable. Its presence is what turns `disabled` into
   * `aria-disabled` -- see the component for why that matters.
   */
  disabledReason?: string;
  testId: string;
  label: string;
  OnIcon: typeof Mic;
  OffIcon: typeof Mic;
  /**
   * What the two states mean, so how each looks.
   *
   * `mute` is the mic alone: on is neutral, off is the destructive fill. In a
   * call red means one thing only, "your mic is muted", so nothing else wears it.
   * `media` is the camera and screen share: off is their ordinary state (an audio
   * call has no camera by design), so it is the neutral toggle, and on, the state
   * others can see, gets the primary fill.
   */
  tone: 'mute' | 'media';
  /** Your own voice activity rings the mic, so you can see you are being heard. */
  speaking?: boolean;
  size: 'desktop' | 'phone';
}

export function CallToggleButton({ active, onClick, disabled, disabledReason, testId, label, OnIcon, OffIcon, tone, speaking = false, size }: CallToggleButtonProps): JSX.Element {
  const Icon: typeof Mic = active ? OnIcon : OffIcon;
  // `disabled` removes the button from the tab order AND stops it firing mouse
  // events, so neither a keyboard user nor a hovering one can ever be told why
  // it will not work. Where there is something to say, the control stays
  // reachable and announces itself as disabled instead -- and the click is
  // suppressed here rather than by the browser.
  const explained: boolean = Boolean(disabled && disabledReason);
  const reasonId: string = useId();
  return (
    <>
    <Button
      variant="ghost"
      size="icon"
      onClick={explained ? undefined : onClick}
      disabled={disabled && !explained}
      aria-disabled={disabled ? true : undefined}
      data-testid={testId}
      data-speaking={speaking && active ? 'true' : undefined}
      // aria-pressed carries the state, so the label must NOT also flip with
      // it. Paired, they contradict: "Mute microphone" + pressed announced as
      // "Mute microphone, pressed", which a listener reads as *muted* -- while
      // the mic was in fact live. On a privacy control that is the worst
      // possible direction to be wrong in. The label now names the thing and
      // the state names the state, which is what aria-pressed is for.
      aria-pressed={active}
      aria-label={label}
      // The reason is a DESCRIPTION, not part of the name. Folding it into the
      // label would make the name change with something other than what
      // `aria-pressed` announces, and a name that moves under a listener is
      // how the mute button came to say the opposite of the truth.
      aria-describedby={explained ? reasonId : undefined}
      // The visible tooltip can still say what the click will DO, because a
      // sighted user reads it alongside the icon rather than as a sentence.
      title={explained ? disabledReason : active ? `${label} on` : `${label} off`}
      className={cn(
        CALL_BUTTON_SIZE[size],
        'shrink-0 rounded-full transition-colors',
        // Looks disabled without being disabled.
        explained && 'pointer-events-auto cursor-not-allowed opacity-50',
        speaking && active && 'ring-2 ring-primary-accent/75 ring-offset-2 ring-offset-background',
        tone === 'media'
          ? active
            // On: accented, and ringed so it reads as live at a glance rather
            // than as merely selected.
            ? 'bg-primary text-primary-foreground ring-2 ring-ring/40 hover:bg-primary/90'
            : 'bg-surface text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-surface/80'
          : active
            ? 'bg-surface text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-surface/80'
            // Destructive fill for "off" is the universal convention for a muted
            // mic, and it survives every workspace theme because it is a token.
            : 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
      )}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
    {explained && (
      // Off-screen rather than `hidden`: a display:none element is not
      // announced, so the description would resolve to nothing at all.
      <span id={reasonId} className="sr-only">{disabledReason}</span>
    )}
    </>
  );
}
