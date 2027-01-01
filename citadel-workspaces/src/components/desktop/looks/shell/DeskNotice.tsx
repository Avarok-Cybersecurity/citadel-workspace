/** One line about what was just done, with its way back while that lasts; Ctrl Z does the same. */
import type { CSSProperties } from 'react';
import { NOTICE_MS, type NoticeBoard } from '../../use-notice';

export function DeskNotice({ notice }: { notice: NoticeBoard }): JSX.Element {
  const { now } = notice;
  return (
    <div className="desk-notice-room" role="status">
      {now !== null && (
        <div key={now.n} className="desk-notice" data-testid="desk-notice" style={{ '--drain': `${NOTICE_MS}ms` } as CSSProperties}>
          <span>{now.text}</span>
          {now.undo !== null && <button type="button" onClick={now.undo} aria-keyshortcuts="Control+Z" data-testid="desk-undo">Undo</button>}
          <span aria-hidden="true" className="desk-notice-drain" />
        </div>
      )}
    </div>
  );
}
