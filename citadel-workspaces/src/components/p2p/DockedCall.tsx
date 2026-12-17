/**
 * Below a direct chat's header during a call: the call's notices and, for video, a shared screen
 * or a failure, its media stage (CallDock). Nothing for an audio call, whose header is the call.
 */
import { CallDock } from '@/components/call/CallDock';
import type { DirectCallBinding } from './hooks/use-direct-call';

export function DockedCall({ binding }: { binding: DirectCallBinding }): JSX.Element | null {
  if (!binding.call) return null;
  return <CallDock call={binding.call} />;
}
