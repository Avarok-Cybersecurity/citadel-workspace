/**
 * Everyone in a window, folded down from its bar: this person first, then the others with what they
 * are, since when, and the way to write to them. The first three, when there are more than four, and
 * the rest when asked for.
 */
import { useId, useState, type ReactNode, type RefObject } from 'react';
import { ChevronRight, MessageCircle } from 'lucide-react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { useSelfName } from '@/hooks/use-self-name';
import type { WindowPerson } from '@/lib/desktop/people/window-people';
import { formatWhen } from '@/lib/format-time';
import { useDeskPorts } from '../desk-ports';
import { usePanelFocus } from './use-panel-focus';

/** This many others are all shown at once; of more, FIRST and a way to the rest. */
const ALL_OF: number = 4;
const FIRST: number = 3;

interface PeoplePanelProps { people: readonly WindowPerson[]; /** What it was opened by. */ opener: RefObject<HTMLElement>; onClose: () => void }

function Who({ username, name, note, line, bot, children }: { username: string; name: string; note: string | null; line: string; bot: boolean; children?: ReactNode }): JSX.Element {
  return (
    <li className="desk-people-row" data-kind={bot ? 'bot' : 'person'}>
      <MemberAvatar username={username} name={name} bot={bot} className="h-[36px] w-[36px] text-[13px]" />
      <span className="desk-people-who"><span><strong>{name}</strong>{note !== null && <span className="desk-people-faint"> · {note}</span>}</span><small className="desk-people-faint">{line}</small></span>
      {children}
    </li>
  );
}

export function PeoplePanel({ people, opener, onClose }: PeoplePanelProps): JSX.Element {
  const message: (cid: bigint, username: string) => void = useDeskPorts().people.useMessage();
  const self: ReturnType<typeof useSelfName> = useSelfName();
  const [every, setEvery] = useState<boolean>(false);
  const panel: RefObject<HTMLDivElement> = usePanelFocus(opener, onClose);
  const title: string = useId();
  const shown: readonly WindowPerson[] = every || people.length <= ALL_OF ? people : people.slice(0, FIRST);
  const rest: number = people.length - shown.length;
  const me: string = self.name ?? self.username ?? 'You';
  return (
    <div ref={panel} role="dialog" aria-labelledby={title} tabIndex={-1} className="desk-people-panel" data-testid="desk-people-list">
      <h3 id={title} className="desk-people-head">In this window<span>{people.length + 1}</span></h3>
      <ul className="desk-people-rows">
        <Who username={self.username ?? me} name={me} note={me === 'You' ? null : 'you'} line="It is your window. Only you type here." bot={false} />
        {shown.map((p: WindowPerson): JSX.Element => (
          <Who key={p.cid.toString()} username={p.username ?? p.name} name={p.name} note={p.kind === 'bot' ? 'a bot' : null} line={`Here since ${formatWhen(p.since)}`} bot={p.kind === 'bot'}>
            <button type="button" className="desk-people-write" aria-label={`Message ${p.name}`} title={`Message ${p.name}`} onClick={(): void => { onClose(); message(p.cid, p.username ?? p.name); }}><MessageCircle aria-hidden className="h-[18px] w-[18px]" /></button>
          </Who>
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" className="desk-people-row desk-people-more" data-testid="desk-people-more" onClick={(): void => { setEvery(true); panel.current?.focus({ preventScroll: true }); }}>
          <span aria-hidden="true" className="desk-people-n">+{rest}</span>
          <span className="desk-people-who"><strong>{rest} more</strong><small className="desk-people-faint">Show everyone</small></span>
          <ChevronRight aria-hidden className="mx-[12px] h-[18px] w-[18px] flex-none" />
        </button>
      )}
      <p className="desk-people-foot desk-people-faint">Each of them has it open on their own computer. What this window shows is not sent to them.</p>
    </div>
  );
}
