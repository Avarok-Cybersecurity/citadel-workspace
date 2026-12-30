/**
 * The workspace's published page: what visitors see, the draft of what they will, and the versions
 * before. Saving keeps the draft and changes nothing for visitors; publishing is its own button.
 * Draws only: its requests are the PublishingApi it is given.
 */
import { useRef, type RefObject } from 'react';
import type { PublishDraft } from 'citadel-workspace-client-ts';
import { useConfirm } from '@/components/shared/confirm-dialog';
import { useUnsavedMdxGuard } from '@/components/office/use-unsaved-mdx-guard';
import { formatDateTime } from '@/lib/format-time';
import { mayLeaveEditor } from '@/lib/leave-editor';
import { whyNotPublish } from '@/lib/publishing/draft-form';
import type { PublishingApi } from '@/lib/publishing/types';
import { cn } from '@/lib/utils';
import { DraftEditor } from './DraftEditor';
import { PublishingNotice } from './PublishingNotice';
import { PublishStatusCard } from './PublishStatusCard';
import { VersionList } from './VersionList';
import { BUTTON, BUTTON_PRIMARY, MUTED } from './publishing-styles';
import { usePublishing, type Publishing } from './use-publishing';

export interface PublishedPageProps {
  api: PublishingApi;
  workspaceName: string;
  canEdit: boolean;
  canPublish: boolean;
  /** A member's shown name for the username a draft or version carries. */
  nameOf: (username: string) => string;
}

const TAKE_DOWN: { title: string; description: string; confirmLabel: string } = {
  title: 'Take the page down?',
  description: 'Its address stops working at once. The draft and the published versions are kept, so you can publish it again.',
  confirmLabel: 'Take down',
};

function savedLine(draft: PublishDraft | null, unsaved: boolean, nameOf: (username: string) => string): string {
  if (unsaved) return 'You have changes that are not saved.';
  return draft === null ? 'Nothing saved yet.' : `Saved by ${nameOf(draft.by)} on ${formatDateTime(Number(draft.at) * 1000)}.`;
}

export function PublishedPage({ api, workspaceName, canEdit, canPublish, nameOf }: PublishedPageProps): JSX.Element {
  const page: Publishing = usePublishing(api, workspaceName);
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const html: RefObject<HTMLTextAreaElement> = useRef<HTMLTextAreaElement>(null);
  const { state, busy, unsaved, failed } = page;
  // The same guard as the internal page's editor: leaving, or closing the tab, asks first. It compares with what it first saw.
  useUnsavedMdxGuard({ isEditing: state !== undefined, content: unsaved ? 'typed' : 'as saved', ownerId: 'published-page' });

  const reload = async (): Promise<void> => { if (await mayLeaveEditor(confirm)) await page.reload(); };
  const takeDown = async (): Promise<void> => { if (await confirm(TAKE_DOWN)) await page.takeDown(); };
  const notice: JSX.Element | null = failed === null ? null
    : <PublishingNotice failed={failed} focusFields={(): void => html.current?.focus()} reload={reload} dismiss={page.dismiss} />;

  if (state === undefined) {
    return <div className="page-column py-[18px]" data-testid="published-page">{notice ?? <p role="status" className={cn(MUTED, 'text-[13px]')}>Loading the published page…</p>}</div>;
  }
  const blocked: string | null = whyNotPublish(state, unsaved);
  const working: boolean = busy !== null;
  return (
    <div className="page-column grid gap-[14px] py-[18px]" data-testid="published-page">
      <div>
        <h2 className="text-[18px] font-bold text-foreground">Published page</h2>
        <p className={cn(MUTED, 'text-[13px]')}>For people outside {workspaceName}. What members read on the other page is never published.</p>
      </div>
      {notice}
      <PublishStatusCard state={state} nameOf={nameOf} canPublish={canPublish} busy={working} onTakeDown={(): void => { void takeDown(); }} />
      <DraftEditor fields={page.fields} onChange={page.setFields} limits={state.limits} htmlRef={html} savedLine={savedLine(state.draft, unsaved, nameOf)}
        readOnly={canEdit ? null : 'You can publish this draft, but not change it.'}>
        <div className="flex flex-wrap items-center justify-end gap-[8px] border-t border-border px-[16px] py-[12px]">
          <p className={cn(MUTED, 'min-w-0 flex-1 basis-[220px] max-md:basis-full')} data-testid="publish-why" id="publish-why">
            {canPublish ? blocked ?? 'Publishing makes this draft readable by anyone on the internet.' : 'Saving does not publish. Someone who may publish pages does that.'}
          </p>
          {canEdit && (
            <button type="button" className={BUTTON} disabled={working || (!unsaved && state.draft !== null)} onClick={(): void => { void page.save(); }} data-testid="publish-save">
              {busy === 'save' ? 'Saving…' : 'Save draft'}
            </button>
          )}
          {canPublish && (
            <button type="button" className={BUTTON_PRIMARY} disabled={working || blocked !== null} aria-describedby="publish-why" onClick={(): void => { void page.publish(); }} data-testid="publish-publish">
              {busy === 'publish' ? 'Publishing…' : 'Publish'}
            </button>
          )}
        </div>
      </DraftEditor>
      <VersionList state={state} nameOf={nameOf} canPublish={canPublish} busy={working} onRestore={(id: string): void => { void page.restore(id); }} />
    </div>
  );
}
