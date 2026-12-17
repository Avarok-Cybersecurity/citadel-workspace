/**
 * Who is typing, drawn where their message will appear: an incoming bubble at the foot of the
 * conversation holding three dots, as Messages on an iPhone draws it. Same shape and colours as an
 * incoming message (getBubbleStyles), left-aligned; in a group, the typists' faces beside it and
 * their names above it ("Ada and 2 others"), as a message names its sender.
 *
 * Always laid out, inside the scrolling list and below the transcript: it opens and closes in
 * place (styles/typing-pill.css), so it never moves the composer, and the list's stick-to-bottom
 * sees it as content growing. A reader at the bottom is kept there; a reader up in the history is
 * left where they are. Decoration only: TypingAnnouncer says who started typing, once.
 */
import '@/styles/typing-pill.css';
import { useEffect, useRef } from 'react';
import type { Typist } from '@/lib/chat/transport/chat-transport';
import { AvatarGroup, type AvatarGroupPerson } from '@/components/shared/avatar-group/AvatarGroup';
import type { GroupNoun } from '@/components/shared/avatar-group/avatar-group-layout';
import { BUBBLE_BOX, getBubbleStyles } from '@/components/p2p/bubbles/types';
import { BUBBLE_ROW } from '@/components/p2p/bubbles/BubbleColumn';
import { TYPING_AVATARS_MAX, typistsLabel } from '@/lib/chat/typing/typing-words';

const NOUN: GroupNoun = { one: 'person typing', many: 'people typing' };

interface TypingBubbleProps {
  typing: readonly Typist[];
  /** A group's bubble shows who; a direct chat's needs no name (the transport's `namesSenders`). */
  namesSenders: boolean;
}

export function TypingBubble({ typing, namesSenders }: TypingBubbleProps): JSX.Element {
  // Held through the close, so the bubble fades out still showing who it was.
  const last: React.MutableRefObject<readonly Typist[]> = useRef<readonly Typist[]>(typing);
  useEffect((): void => { if (typing.length > 0) last.current = typing; });
  const on: boolean = typing.length > 0;
  const shown: readonly Typist[] = on ? typing : last.current;
  const label: string | null = namesSenders ? typistsLabel(shown) : null;
  const people: AvatarGroupPerson[] = shown.map((t: Typist): AvatarGroupPerson => ({ username: t.username, name: t.name, online: null }));
  return (
    <div aria-hidden="true" className="typing-bubble-slot" data-typing={on} data-testid="chat-typing-bubble">
      <div className="min-h-0 overflow-hidden">
        <div className={`${BUBBLE_ROW} typing-bubble pt-[14px]`}>
          {namesSenders && people.length > 0 && (
            <AvatarGroup people={people} total={people.length} layout="stack" size={28} max={TYPING_AVATARS_MAX}
              surface="background" presence={false} noun={NOUN} availablePx={null} onOpen={null} />
          )}
          <div className="flex min-w-0 flex-col items-start gap-[4px]">
            {label !== null && (
              <span className="max-w-full truncate text-[length:calc(13rem/14)] font-semibold leading-[18px] text-foreground" data-testid="chat-typing-who">{label}</span>
            )}
            <div className={`${BUBBLE_BOX} ${getBubbleStyles(false, false)} typing-bubble-box`}>
              <span className="typing-dots"><span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" /></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
