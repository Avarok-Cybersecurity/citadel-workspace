/**
 * The ways this desktop is shown to somebody else now (desk-ports.ts `useSeeing`), as the page
 * knows them: today, its own screen share in a call. What counts as a way is
 * lib/desktop/seen-by-others.ts's to say; this only reads the call.
 */
import { useMemo } from 'react';
import { useCall } from '@/lib/call/call-context';
import { waysSeen, type Seeing } from '@/lib/desktop/seen-by-others';

export function useDeskSeeing(): readonly Seeing[] {
  const { call } = useCall();
  const screenShared: boolean = call !== null && call.selfMedia.screen;
  return useMemo((): readonly Seeing[] => waysSeen({ screenShared }), [screenShared]);
}
