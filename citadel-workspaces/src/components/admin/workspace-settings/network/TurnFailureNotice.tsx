/**
 * A WorkspaceTurn request that failed, drawn with its RecoveryRoute surface: the words for its
 * refusal kind (or the silence) and the way out that kind offers. One switch over the ways, so
 * every refusal the server can send is said and offered something here.
 */
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import { turnFailureText, turnFailureWay, type TurnFailure, type TurnRefusalWay } from '@/lib/turn-servers/refusal';

const ASK_ABOUT: string = "Could I have the Manage network permission, to manage this workspace's TURN servers?";

/** How a failure is tried again: in a form, by typing the emptied secret again; elsewhere, by sending again. */
export type TryAgain = { focus: () => void; secretWord: string } | { retry: () => Promise<void> };

interface TurnFailureNoticeProps {
  failure: TurnFailure;
  title: string;
  /** Reads the list again: it shows the limit, or a server someone else deleted gone. */
  reList: () => Promise<void>;
  again: TryAgain;
  className?: string;
}

function routeFor(way: TurnRefusalWay, failure: TurnFailure, again: TryAgain, reList: () => Promise<void>): Recovery {
  switch (way) {
    case 'permission': return recovery('turn-server.permission', { askAbout: ASK_ABOUT });
    case 'limit': return recovery('turn-server.limit', { retry: reList });
    case 'not-found': return recovery('turn-server.not-found', { retry: reList });
    case 'try-again':
      if ('focus' in again) return recovery('turn-server.save-refused', { focus: again.focus });
      return recovery(failure.kind === 'silent' ? 'turn-server.no-answer' : 'turn-server.refused', { retry: again.retry });
  }
}

export function TurnFailureNotice({ failure, title, reList, again, className }: TurnFailureNoticeProps): JSX.Element {
  const way: TurnRefusalWay = turnFailureWay(failure);
  const retype: string = way === 'try-again' && 'focus' in again ? ` Type the ${again.secretWord} again, then save.` : '';
  return (
    <RecoveryNotice className={className} title={title} recovery={routeFor(way, failure, again, reList)}
      message={`${turnFailureText(failure)}${retype}`} />
  );
}
