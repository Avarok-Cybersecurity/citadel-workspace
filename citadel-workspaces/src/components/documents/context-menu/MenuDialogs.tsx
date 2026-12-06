/**
 * The forms the context menu opens: a link (filled with the link around the caret, to edit
 * it), a comment, an image's alternative text, a column's width and a row's height. Each starts
 * from what the document says at the moment the menu opened, except the comment, whose draft
 * survives a stray close as the ribbon's does. Every one submits through the ribbon's runner, so
 * a refusal is said and focus returns to the document.
 */
import { useState, type ChangeEvent } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MIN_COLUMN_WIDTH, type EditorContext, type ImageAtSelection, type TableAtSelection } from '@/lib/cdoc/editor/controller';
import { linkTarget, type LinkTarget } from '../ribbon/link-target';
import { FormDialog, type FieldState } from '../ribbon/FormDialog';
import { COMMENT_NEEDS_AUTHOR, COMMENT_NEEDS_TEXT, CommentTextField, commentDescription, LinkAddressField, newComment } from '../ribbon/form-fields';
import type { RibbonEditor } from '../ribbon/editor-context';
import { useRibbon, type Ribbon } from '../ribbon/ribbon-context';
import type { MenuDialog } from './menu-items';
import { columnWidthCommand, columnWidthOf, parsePoints, points, ROW_RULES, rowHeightCommand, rowRuleOf, type RowForm, type RowRuleKind } from './table-size-form';

export interface OpenDialog {
  readonly dialog: MenuDialog;
  /** The document where the menu opened. */
  readonly context: EditorContext;
}

interface Closing {
  readonly onClose: () => void;
}

const FIELD: string = 'min-h-[44px]';

function SizeField({ id, label, value, onChange, field }: { id: string; label: string; value: string; onChange: (v: string) => void; field: FieldState }): JSX.Element {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} data-testid={id} inputMode="decimal" className={FIELD} value={value} aria-invalid={field.invalid} aria-describedby={field.describedBy}
        onChange={(e: ChangeEvent<HTMLInputElement>): void => onChange(e.target.value)} />
    </div>
  );
}

function LinkDialog({ link, onClose }: { link: string | null } & Closing): JSX.Element {
  const { run }: Ribbon = useRibbon();
  const [address, setAddress] = useState<string>(link ?? '');
  const target: LinkTarget = linkTarget(address);
  return (
    <FormDialog testId="docs-menu-link" open onOpenChange={(open: boolean): void => { if (!open) onClose(); }} trigger={null}
      title={link === null ? 'Add link' : 'Edit link'} submitLabel={link === null ? 'Add link' : 'Save link'}
      description={link === null ? 'Links the selected text, or inserts the address as a link at the cursor.' : 'Changes where the link at the cursor goes.'}
      invalid={target.ok ? null : target.reason} dirty={address.trim() !== (link ?? '')} onDiscard={(): void => undefined}
      onSubmit={(): void => { if (target.ok) void run({ name: 'insertLink', href: target.href }, link === null ? 'add the link' : 'change the link'); }}>
      {(field: FieldState): JSX.Element => <LinkAddressField id="docs-menu-link-address" value={address} onChange={setAddress} field={field} />}
    </FormDialog>
  );
}

function CommentDialog({ author, text, setText, onClose }: { author: string | null; text: string; setText: (t: string) => void } & Closing): JSX.Element {
  const { run, environment }: Ribbon = useRibbon();
  return (
    <FormDialog testId="docs-menu-comment" open onOpenChange={(open: boolean): void => { if (!open) onClose(); }} trigger={null}
      title="New comment" description={commentDescription(author)} submitLabel="Comment"
      invalid={author === null ? COMMENT_NEEDS_AUTHOR : text.trim() === '' ? COMMENT_NEEDS_TEXT : null} dirty={text.trim() !== ''}
      onDiscard={(): void => setText('')}
      onSubmit={(): void => {
        if (author === null) return;
        setText('');
        void run({ name: 'insertComment', comment: newComment(author, text, environment) }, 'add the comment');
      }}>
      {(field: FieldState): JSX.Element => <CommentTextField id="docs-menu-comment-text" value={text} onChange={setText} field={field} />}
    </FormDialog>
  );
}

function AltDialog({ image, onClose }: { image: ImageAtSelection } & Closing): JSX.Element {
  const { attempt }: Ribbon = useRibbon();
  const [alt, setAlt] = useState<string>(image.alt ?? '');
  return (
    <FormDialog testId="docs-menu-alt" open onOpenChange={(open: boolean): void => { if (!open) onClose(); }} trigger={null}
      title="Alternative text" description="What the picture shows, for someone who cannot see it. Leave it empty for a decorative picture."
      submitLabel="Save" invalid={null} dirty={alt !== (image.alt ?? '')} onDiscard={(): void => undefined}
      onSubmit={(): void => {
        void attempt('set the alternative text', async (editor: RibbonEditor): Promise<void> => {
          await editor.execute({ name: 'setSelection', anchor: image.from, head: image.to });
          await editor.execute({ name: 'setImageAlt', alt });
        });
      }}>
      {(field: FieldState): JSX.Element => (
        <div className="space-y-2">
          <Label htmlFor="docs-menu-alt-text">Alternative text</Label>
          <Input id="docs-menu-alt-text" data-testid="docs-menu-alt-text" className={FIELD} value={alt} aria-invalid={field.invalid} aria-describedby={field.describedBy}
            onChange={(e: ChangeEvent<HTMLInputElement>): void => setAlt(e.target.value)} />
        </div>
      )}
    </FormDialog>
  );
}

function ColumnDialog({ table, onClose }: { table: TableAtSelection } & Closing): JSX.Element {
  const { run }: Ribbon = useRibbon();
  const [text, setText] = useState<string>(points(columnWidthOf(table)));
  const parsed: ReturnType<typeof parsePoints> = parsePoints(text, MIN_COLUMN_WIDTH);
  return (
    <FormDialog testId="docs-menu-column-width" open onOpenChange={(open: boolean): void => { if (!open) onClose(); }} trigger={null}
      title="Column width" description={`The width of column ${table.cell.col + 1} of ${table.cols}, in points.`} submitLabel="Set width"
      invalid={parsed.ok ? null : parsed.reason} dirty={text !== points(columnWidthOf(table))} onDiscard={(): void => undefined}
      onSubmit={(): void => { if (parsed.ok) void run(columnWidthCommand(table, parsed.size), 'resize the column'); }}>
      {(field: FieldState): JSX.Element => <SizeField id="docs-menu-column-width-value" label="Width (pt)" value={text} onChange={setText} field={field} />}
    </FormDialog>
  );
}

function RowDialog({ table, onClose }: { table: TableAtSelection } & Closing): JSX.Element {
  const { run }: Ribbon = useRibbon();
  const now: ReturnType<typeof rowRuleOf> = rowRuleOf(table);
  const [kind, setKind] = useState<RowRuleKind>(now.kind);
  const [text, setText] = useState<string>(now.kind === 'auto' ? '' : points(now.height));
  const form: RowForm = rowHeightCommand(table, kind, text);
  return (
    <FormDialog testId="docs-menu-row-height" open onOpenChange={(open: boolean): void => { if (!open) onClose(); }} trigger={null}
      title="Row height" description={`The height of row ${table.cell.row + 1} of ${table.rows}.`} submitLabel="Set height"
      invalid={form.ok ? null : form.reason} dirty={kind !== now.kind || text !== (now.kind === 'auto' ? '' : points(now.height))} onDiscard={(): void => undefined}
      onSubmit={(): void => { if (form.ok) void run(form.command, 'resize the row'); }}>
      {(field: FieldState): JSX.Element => (
        <>
          <div className="space-y-2">
            <Label htmlFor="docs-menu-row-rule">Height</Label>
            <select id="docs-menu-row-rule" data-testid="docs-menu-row-rule" value={kind}
              className="h-[44px] w-full rounded-md border border-control-border bg-background px-2 text-[14px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(e: ChangeEvent<HTMLSelectElement>): void => setKind(e.target.value as RowRuleKind)}>
              {ROW_RULES.map((r: (typeof ROW_RULES)[number]): JSX.Element => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          {kind !== 'auto' && <SizeField id="docs-menu-row-height-value" label="Height (pt)" value={text} onChange={setText} field={field} />}
        </>
      )}
    </FormDialog>
  );
}

export interface MenuDialogsProps extends Closing {
  readonly open: OpenDialog | null;
  readonly commentAuthor: string | null;
}

/** The open form, if any; the comment's draft is kept here across openings. */
export function MenuDialogs({ open, commentAuthor, onClose }: MenuDialogsProps): JSX.Element | null {
  const [comment, setComment] = useState<string>('');
  if (open === null) return null;
  const { dialog, context }: OpenDialog = open;
  if (dialog === 'link') return <LinkDialog link={context.link} onClose={onClose} />;
  if (dialog === 'comment') return <CommentDialog author={commentAuthor} text={comment} setText={setComment} onClose={onClose} />;
  if (dialog === 'imageAlt') return context.image === null ? null : <AltDialog image={context.image} onClose={onClose} />;
  if (context.table === null) return null;
  return dialog === 'columnWidth' ? <ColumnDialog table={context.table} onClose={onClose} /> : <RowDialog table={context.table} onClose={onClose} />;
}
