import type { JSX } from 'react';
import { AlertCircle } from 'lucide-react';
import { peerOutdatedDetail } from '@/lib/call/peer-outdated';
import type { CallParticipant } from '@/lib/call/call-state';
import { useRosterName } from './use-roster-name';

/** The people of a group call this device cannot reach, and what each of them needs. */
export function CouldNotJoin({ participants }: { participants: CallParticipant[] }): JSX.Element {
  return (
    <>
      {participants.map((p) => p.refusal !== undefined && <Row key={p.cid.toString()} participant={p} refusal={p.refusal} />)}
    </>
  );
}

function Row({ participant, refusal }: { participant: CallParticipant; refusal: NonNullable<CallParticipant['refusal']> }): JSX.Element {
  const name: string = useRosterName(participant.cid, participant.username);
  return (
    <div role="status" data-testid="call-could-not-join" className="mb-2 flex items-center gap-2 rounded-md bg-surface px-3 py-2">
      <AlertCircle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="min-w-0 break-words text-xs text-muted-foreground">{peerOutdatedDetail(refusal, name || null)}</p>
    </div>
  );
}
