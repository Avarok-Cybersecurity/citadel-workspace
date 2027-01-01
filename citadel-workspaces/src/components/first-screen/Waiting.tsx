import { Trace } from '@/components/loading/Trace';
import { CARD_TITLE } from './ScreenCard';

export const WAITING_BODY: string = 'text-[14px] leading-[20px] text-muted-foreground';

export interface WaitingProps {
  title: string;
  body: string;
}

/** What a page outside the shell waits for, and what will come of it by itself. */
export function Waiting({ title, body }: WaitingProps): JSX.Element {
  return (
    <div data-testid="page-waiting">
      <h1 className={`flex items-center gap-[10px] ${CARD_TITLE}`}><Trace className="h-[14px] w-[14px]" label={null} />{title}</h1>
      <p className={`mt-[8px] ${WAITING_BODY}`}>{body}</p>
    </div>
  );
}
