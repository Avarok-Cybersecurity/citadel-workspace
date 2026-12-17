/**
 * The call's layout as React state: lib/call/call-layout-mode decides, this keeps the clock.
 *
 * The person's own "hide video" choice is held outside the tree, by call id, because the stage
 * (which offers Collapse) and the header (which offers Show video) are different components in
 * different parts of the page.
 */
import { useEffect, useReducer, useRef, useSyncExternalStore, type MutableRefObject } from 'react';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { callLayoutMode, collapseDueIn, hasVisualMedia, stageShown, type CallLayoutMode } from '@/lib/call/call-layout-mode';
import type { CallState } from '@/lib/call/call-state';

/** The call whose video the person hid; null when none. */
export const videoHiddenFor: ValueStore<string | null> = createValueStore<string | null>('call-video-hidden', null);

export interface CallLayout {
  mode: CallLayoutMode;
  /** Whether the media stage is on screen (a failure always is). */
  stage: boolean;
  /** Video is on and the person chose to hide it: the header offers it back. */
  videoHidden: boolean;
  collapse: () => void;
  expand: () => void;
}

/** Whether this call's video is hidden by the person's own choice. */
export function useVideoHiddenByChoice(callId: string): boolean {
  return useSyncExternalStore(videoHiddenFor.subscribe, videoHiddenFor.get) === callId;
}

export function useCallLayout(call: CallState): CallLayout {
  const visual: boolean = hasVisualMedia(call);
  const hiddenByChoice: boolean = useVideoHiddenByChoice(call.callId);
  const lastVisualAt: MutableRefObject<number | null> = useRef<number | null>(null);
  const [, rerender] = useReducer((n: number): number => n + 1, 0);
  const now: number = Date.now();
  if (visual) lastVisualAt.current = now;

  // Once every visual stream is off the choice has nothing left to hide; the next camera expands again.
  useEffect(() => {
    if (!visual && hiddenByChoice) videoHiddenFor.set(null);
  }, [visual, hiddenByChoice]);

  // The grace period ends on a timer, not on the next unrelated render.
  useEffect(() => {
    const due: number | null = collapseDueIn({ visual, lastVisualAt: lastVisualAt.current, now: Date.now() });
    if (due === null) return undefined;
    const timer: number = window.setTimeout(rerender, due);
    return (): void => window.clearTimeout(timer);
  }, [visual]);

  const mode: CallLayoutMode = callLayoutMode({ visual, lastVisualAt: lastVisualAt.current, now, hiddenByChoice });
  return {
    mode,
    stage: stageShown(call.status, mode),
    videoHidden: visual && hiddenByChoice,
    collapse: (): void => videoHiddenFor.set(call.callId),
    expand: (): void => videoHiddenFor.set(null),
  };
}
