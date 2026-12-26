/**
 * Who is on the call, in the header: one face for a 1:1 call, a stack of three and "+N" for a
 * group. Speaking is a ring plus sr-only text, muted a badge plus sr-only text, so colour is never
 * the only cue (WCAG 1.4.1). The stack is a button that opens the participant tray, in flow.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { MicOff } from 'lucide-react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { nextFront, stackFaces, SPEAKER_HOLD_MS, type FrontPick } from '@/lib/call/call-layout-mode';
import type { CallParticipant } from '@/lib/call/call-state';
import { cn } from '@/lib/utils';
import { useRosterName } from './use-roster-name';

interface FaceProps {
  username: string;
  name: string;
  speaking: boolean;
  muted: boolean;
  /** Halo rings while a call rings out or in; static under reduced motion. */
  ringing?: boolean;
  /** Dimmed while the call is reconnecting. */
  dim?: boolean;
  size: 'header' | 'stack' | 'chip';
}

const SIZE: Readonly<Record<FaceProps['size'], string>> = { header: 'h-[40px] w-[40px] max-md:h-[32px] max-md:w-[32px]', stack: 'h-[28px] w-[28px] text-xs', chip: 'h-[22px] w-[22px] text-xs' };

export function CallFace({ username, name, speaking, muted, ringing = false, dim = false, size }: FaceProps): JSX.Element {
  return (
    <span className="relative inline-flex shrink-0 rounded-full" data-testid={`call-face-${username}`} data-speaking={speaking ? 'true' : undefined}>
      {ringing && (
        <>
          <span aria-hidden="true" className="absolute inset-0 rounded-full border-2 border-primary-accent motion-safe:animate-ring-pulse" />
          <span aria-hidden="true" className="absolute inset-0 rounded-full border-2 border-primary-accent motion-safe:animate-ring-pulse motion-safe:[animation-delay:1.2s]" />
        </>
      )}
      <MemberAvatar username={username} name={name}
        className={cn(SIZE[size], 'ring-2 ring-background', speaking && 'ring-primary-accent ring-offset-2 ring-offset-background', ringing && 'ring-primary-accent/70', dim && 'opacity-60 saturate-50')} />
      {muted && (
        <span className="absolute -bottom-1 -right-1 grid h-[14px] w-[14px] place-items-center rounded-full bg-destructive text-destructive-foreground ring-2 ring-background" aria-hidden="true">
          <MicOff className="h-[9px] w-[9px]" />
        </span>
      )}
      {speaking && <span className="sr-only">speaking</span>}
      {muted && <span className="sr-only">muted</span>}
    </span>
  );
}

function StackFace({ person }: { person: CallParticipant }): JSX.Element {
  const name: string = useRosterName(person.cid, person.username);
  return <CallFace username={person.username} name={name} speaking={person.speaking} muted={!person.media.audio} size="stack" />;
}

/** The front face, held SPEAKER_HOLD_MS so the stack does not reshuffle on every breath. */
function useStackFront(people: readonly CallParticipant[]): bigint | null {
  const pick: MutableRefObject<FrontPick> = useRef<FrontPick>({ cid: null, since: 0 });
  const [, setTick] = useState<number>(0);
  const speaking: bigint[] = people.filter((p: CallParticipant): boolean => p.speaking).map((p: CallParticipant): bigint => p.cid);
  pick.current = nextFront(pick.current, speaking, people.map((p: CallParticipant): bigint => p.cid), Date.now());
  const waiting: boolean = speaking.length > 0 && pick.current.cid !== null && !speaking.includes(pick.current.cid);
  // A speaker waiting for the hold to end gets the front when it does, not at some later render.
  useEffect(() => {
    if (!waiting) return undefined;
    const timer: number = window.setTimeout((): void => setTick((n: number): number => n + 1), SPEAKER_HOLD_MS);
    return (): void => window.clearTimeout(timer);
  }, [waiting]);
  return pick.current.cid;
}

export function CallAvatarStack({ people, open, onToggle, trayId }: { people: readonly CallParticipant[]; open: boolean; onToggle: () => void; trayId: string }): JSX.Element {
  const front: bigint | null = useStackFront(people);
  const { faces, overflow } = stackFaces(people, front);
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={trayId} data-testid="call-avatar-stack"
      aria-label={`Participants, ${people.length} ${people.length === 1 ? 'other person' : 'other people'}`}
      className="flex min-h-[44px] shrink-0 items-center rounded-full px-[2px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {faces.map((p: CallParticipant, i: number) => (
        <span key={p.cid.toString()} className="-mr-[3px]" style={{ zIndex: faces.length - i }}><StackFace person={p} /></span>
      ))}
      {overflow > 0 && (
        <span className="ml-[10px] grid h-[22px] min-w-[26px] place-items-center rounded-full bg-primary/15 px-[6px] text-xs font-semibold text-primary-accent" data-testid="call-stack-overflow">+{overflow}</span>
      )}
    </button>
  );
}

function TrayPerson({ person }: { person: CallParticipant }): JSX.Element {
  const name: string = useRosterName(person.cid, person.username);
  return (
    <li className="inline-flex items-center gap-[6px] rounded-full bg-surface py-[3px] pl-[3px] pr-[9px] text-xs">
      <CallFace username={person.username} name={name} speaking={person.speaking} muted={!person.media.audio} size="chip" />
      <span className="truncate">{name}</span>
      {person.status === 'invited' && <span className="text-muted-foreground">ringing</span>}
    </li>
  );
}

/** Everyone on the call, with their mic and speaking state: in flow, below the header. */
export function CallParticipantsTray({ id, people }: { id: string; people: readonly CallParticipant[] }): JSX.Element {
  return (
    <div id={id} className="border-b border-border bg-primary/5 px-[14px] py-2" data-testid="call-participants-tray">
      <ul className="m-0 flex list-none flex-wrap gap-[6px] p-0" aria-label="On the call">
        {people.map((p: CallParticipant) => <TrayPerson key={p.cid.toString()} person={p} />)}
        <li className="inline-flex items-center rounded-full bg-surface px-[9px] py-[3px] text-xs">You</li>
      </ul>
    </div>
  );
}
