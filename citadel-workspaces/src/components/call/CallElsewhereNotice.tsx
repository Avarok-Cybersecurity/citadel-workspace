/**
 * Below a live call's header when its media is held by another window of this session: where
 * the call is, and one tap to move it here. See lib/call/identity/held-elsewhere.ts.
 */
import { useEffect, useState } from 'react';
import { MonitorSmartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { eventEmitter } from '@/lib/event-emitter';
import { callIdentity } from '@/lib/call/identity/call-identity';
import { CALL_HELD_ELSEWHERE, CALL_MOVE_HERE, MOVE_IT_HERE, OPEN_IN_ANOTHER_WINDOW } from '@/lib/call/identity/identity-events';

export function CallElsewhereNotice(): JSX.Element | null {
  const [held, setHeld] = useState<boolean>((): boolean => callIdentity.peersHeldElsewhere().length > 0);
  const [moving, setMoving] = useState<boolean>(false);
  useEffect(() => {
    return eventEmitter.on(CALL_HELD_ELSEWHERE, (change: { held: boolean }): void => {
      setHeld(change.held);
      setMoving(false);
    });
  }, []);
  if (!held) return null;
  return (
    <div role="status" data-testid="call-elsewhere-notice"
      className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2 text-sm text-foreground">
      <MonitorSmartphone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-[12rem]">{OPEN_IN_ANOTHER_WINDOW}</p>
      <Button size="sm" disabled={moving} data-testid="call-move-here" className="h-[44px] shrink-0 rounded-full md:h-[32px]"
        onClick={(): void => { setMoving(true); eventEmitter.emit(CALL_MOVE_HERE, {}); }}>
        {MOVE_IT_HERE}
      </Button>
    </div>
  );
}
