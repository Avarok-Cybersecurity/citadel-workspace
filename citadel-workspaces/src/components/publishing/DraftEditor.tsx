/**
 * The draft: its title and description for search results, and the page itself as HTML. The preview
 * is this browser drawing what is typed, in a frame that runs no script and has no origin, so
 * nothing a draft holds can act inside the app.
 */
import { useState, type ChangeEvent, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { PublishLimits } from 'citadel-workspace-client-ts';
import type { DraftFields } from '@/lib/publishing/draft-form';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out'
import { cn } from '@/lib/utils';
import { BUTTON, CARD, CARD_HEAD, CONTROL, FIELD, LABEL, MUTED } from './publishing-styles';

/** A page that sets no background is drawn on the browser's own, as a visitor's would be, not on the app's. */
const PAPER: CSSProperties = { colorScheme: 'light', backgroundColor: 'Canvas' };

interface DraftEditorProps {
  fields: DraftFields;
  onChange: (fields: DraftFields) => void;
  /** Why the fields cannot be changed, or null when they can. */
  readOnly: string | null;
  limits: PublishLimits;
  /** Who saved the draft and when, or that nobody has. */
  savedLine: string;
  htmlRef: RefObject<HTMLTextAreaElement>;
  children: ReactNode;
}

export function DraftEditor({ fields, onChange, readOnly, limits, savedLine, htmlRef, children }: DraftEditorProps): JSX.Element {
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  const [preview, setPreview] = useState<boolean>(false);
  const set = (key: keyof DraftFields) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => onChange({ ...fields, [key]: event.target.value });
  return (
    <section aria-label="Draft" className={CARD} data-testid="publish-draft">
      <div className={CARD_HEAD}>
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-foreground">Draft</h3>
          <p className={MUTED} data-testid="publish-saved-line">{savedLine}</p>
        </div>
        <button type="button" className={BUTTON} aria-pressed={preview} onClick={(): void => setPreview(!preview)} data-testid="publish-preview-toggle">
          {preview ? 'Back to the text' : 'Preview'}
        </button>
      </div>
      <div className="grid gap-[14px] px-[16px] py-[14px]">
        {readOnly !== null && <p className={cn(MUTED, 'text-[13px]')}>{readOnly}</p>}
        {preview ? (
          <div className={FIELD}>
            <iframe title="Preview of the draft" sandbox="" srcDoc={fields.html} className="h-[420px] w-full rounded-[8px] border border-control-border" style={PAPER} data-testid="publish-preview" />
            <p className={MUTED}>Scripts, and anything loaded from other sites, are left out of this preview. They work on the published page.</p>
          </div>
        ) : (
          <>
            <div className={FIELD}>
              <label className={LABEL} htmlFor="publish-title">Title</label>
              <input {...optOut} id="publish-title" className={CONTROL} value={fields.title} onChange={set('title')} maxLength={limits.max_title_chars} readOnly={readOnly !== null} />
            </div>
            <div className={FIELD}>
              <label className={LABEL} htmlFor="publish-description">Description</label>
              <input {...optOut} id="publish-description" className={CONTROL} value={fields.description} onChange={set('description')} maxLength={limits.max_description_chars} readOnly={readOnly !== null} aria-describedby="publish-description-hint" />
              <p id="publish-description-hint" className={MUTED}>One sentence for search results. May be empty.</p>
            </div>
            <div className={FIELD}>
              <label className={LABEL} htmlFor="publish-html">Page (HTML)</label>
              <textarea {...optOut} ref={htmlRef} id="publish-html" className={cn(CONTROL, 'h-[360px] resize-y font-mono text-[13px] leading-[1.5]')} value={fields.html} onChange={set('html')}
                readOnly={readOnly !== null} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-describedby="publish-html-hint" />
              <p id="publish-html-hint" className={MUTED}>
                Scripts and styles may be used. The page runs apart from Citadel and cannot reach your workspace. Links to other sites need target=&quot;_blank&quot;.
              </p>
            </div>
          </>
        )}
      </div>
      {children}
    </section>
  );
}
