/**
 * What an app says above its parties while it holds, in the "landscape" skin. Where the look offers
 * something at the same time, it is the answer to that: it stands beside the words, and nowhere else.
 */
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationLine } from '@/lib/citadel-apps/sdk/generated/ConversationLine';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';
import { saidLine } from '../said-line';
import { LookIcon } from './LookArt';

interface LookNoticeProps { notice: ConversationLine | null; answer: DialogAction | null; act: (id: string) => void }

export function LookNotice({ notice, answer, act }: LookNoticeProps): JSX.Element {
  return (
    <div className="al-notice" data-shown={notice === null ? 'no' : 'yes'}>
      {/* Always mounted, so a notice that arrives is read out. */}
      <p role="status" data-testid="app-conversation-notice">{notice !== null && <><LookIcon name="off" /><span>{saidLine(notice)}</span></>}</p>
      {notice !== null && answer !== null && <button type="button" className="al-btn" data-testid="app-look-answer" onClick={(): void => act(answer.id)}>{visibleLine(answer.label)}</button>}
    </div>
  );
}
