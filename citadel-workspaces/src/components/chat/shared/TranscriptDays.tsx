/**
 * A conversation's messages under their days: the one body of every transcript, the chat's
 * (pane/MessageList) and one an app shows (office/app-zone/app-conversation).
 */
import { useMemo } from 'react';
import { groupMessagesByDate } from '@/components/chat/shared';
import { DateSeparator } from './DateSeparator';

interface TranscriptDaysProps<T> {
  messages: T[];
  /** One message's row, with its key. */
  children: (message: T) => JSX.Element;
}

export function TranscriptDays<T extends { timestamp: number | bigint }>({ messages, children }: TranscriptDaysProps<T>): JSX.Element {
  // Memoised: the composer's text is lifted above the list, so EVERY keystroke re-renders it,
  // and without the memo that regrouped the whole conversation on each one.
  const byDate: Record<string, T[]> = useMemo(() => groupMessagesByDate(messages), [messages]);
  return (
    <>
      {Object.entries(byDate).map(([date, day]: [string, T[]]): JSX.Element => (
        <div key={date}>
          <DateSeparator date={date} />
          {/* The rows carry no margin of their own, and the list's `space-y-4` spaces the DAYS.
              Without this gap every message sat flush against the one over it -- most
              visibly a plain message under a live-document bubble, or under a message
              with reaction chips (see check-chat-polish-geometry). */}
          <div className="flex flex-col gap-[14px]">{day.map(children)}</div>
        </div>
      ))}
    </>
  );
}
