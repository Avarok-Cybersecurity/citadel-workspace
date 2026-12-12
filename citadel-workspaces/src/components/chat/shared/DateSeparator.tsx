/**
 * Between one day's messages and the next: the day, as a small label in the middle.
 *
 * Shared because the two chat surfaces had drifted: group chat showed date
 * separators and P2P chat showed none, so a long DM was an undifferentiated
 * run of messages with no way to tell yesterday from last month.
 */
export function DateSeparator({ date }: { date: string }): JSX.Element {
  return (
    <div className="mb-[14px] flex justify-center">
      <span className="rounded-[10px] bg-surface/70 px-[10px] py-[3px] text-xs text-muted-foreground" role="separator" aria-label={date} data-testid="day-label">
        {date}
      </span>
    </div>
  );
}
