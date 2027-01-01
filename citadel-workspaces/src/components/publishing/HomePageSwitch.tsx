/**
 * The workspace's two pages: the one members read, and the one people outside do. Shown to those
 * who may edit or publish the second; everyone else sees the internal page alone, as before.
 * Links, not buttons: each page has its own address in the app.
 */
import type { MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useConfirm } from '@/components/shared/confirm-dialog';
import { mayLeaveEditor } from '@/lib/leave-editor';
import { hasUnsavedEdits } from '@/lib/unsaved-edits';
import { SEGMENT_OFF, SEGMENT_ON } from './publishing-styles';

/** The query that names the published page beside the internal one. */
export const PAGE_PARAM: string = 'page';
export const PUBLISHED: string = 'published';

export function HomePageSwitch({ showing }: { showing: 'internal' | 'published' }): JSX.Element {
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();
  const leaveTo = async (search: string): Promise<void> => { if (await mayLeaveEditor(confirm)) await navigate({ search }); };
  /** A plain click with a draft unsaved asks first; a new tab leaves this page as it is. */
  const leave = (event: MouseEvent, search: string): void => {
    if (!hasUnsavedEdits() || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    void leaveTo(search);
  };
  const segment = (page: 'internal' | 'published', label: string, search: string): JSX.Element => (
    <Link to={{ search }} onClick={(event: MouseEvent): void => leave(event, search)} aria-current={showing === page ? 'page' : undefined} data-testid={`home-page-${page}`}
      className={showing === page ? SEGMENT_ON : SEGMENT_OFF}>{label}</Link>
  );
  return (
    <nav aria-label="This workspace's pages" className="page-column pt-[14px]" data-testid="home-page-switch">
      <div className="flex w-full max-w-[340px] gap-[2px] rounded-[10px] bg-surface p-[3px]">
        {segment('internal', 'For members', '')}
        {segment('published', 'Published page', `?${PAGE_PARAM}=${PUBLISHED}`)}
      </div>
    </nav>
  );
}
