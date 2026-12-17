/**
 * A group or room conversation's header while its call is on: CallHeaderStrip, scoped by roomId.
 * Ringing in stays with the app-wide card and the header's Join button, as before; once this
 * person is in the call, the header becomes it.
 */
import type { ReactNode } from 'react';
import { useCall } from '@/lib/call/call-context';
import { callRoomId, type CallState } from '@/lib/call/call-state';
import { CallHeaderStrip } from './CallHeaderStrip';

/** This room's call while this person is in it; null otherwise. */
export function useRoomCall(roomId: string): CallState | null {
  const { call } = useCall();
  if (call === null || callRoomId(call.home) !== roomId) return null;
  return call.status === 'ended' || call.status === 'ringing-in' ? null : call;
}

interface RoomCallStripProps {
  roomId: string;
  roomName: string;
  trailing?: ReactNode;
  onOpenSettings?: () => void;
}

export function RoomCallStrip({ roomId, roomName, trailing, onOpenSettings }: RoomCallStripProps): JSX.Element | null {
  const call: CallState | null = useRoomCall(roomId);
  if (call === null) return null;
  return <CallHeaderStrip call={call} title={roomName} path={null} trailing={trailing} onOpenSettings={onOpenSettings} />;
}
