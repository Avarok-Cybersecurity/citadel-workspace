/**
 * A call that rang while another was live: declined as busy, and said here, with the way out.
 *
 * The caller hears "already on another call". Without this, the person being called heard
 * nothing at all, so a call that only looked live (held-call.ts ends the ones that are not)
 * could not even be noticed, let alone ended.
 */
import { toast } from 'sonner';

export function announceDeclinedWhileBusy(caller: string, endCurrent: () => void): void {
  toast(`Incoming call from ${caller}: you're already in a call.`, {
    description: `End this call and ask ${caller} to call again.`,
    action: { label: 'End my call', onClick: endCurrent },
  });
}
