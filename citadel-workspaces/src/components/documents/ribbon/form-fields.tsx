/**
 * The fields the ribbon's dialogs and the document's context menu share: a link's address and
 * a comment's text, and the comment a submitted text becomes. One definition each, so the two
 * ways in never drift apart.
 */
import type { ChangeEvent } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { CommentValue } from '@/lib/cdoc/editor/model-values';
import type { FieldState } from './FormDialog';
import type { RibbonEnvironment } from './ribbon-environment';

interface FieldProps {
  /** The input's id and test id. */
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly field: FieldState;
}

export function LinkAddressField({ id, value, onChange, field }: FieldProps): JSX.Element {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Address</Label>
      <Input id={id} data-testid={id} type="url" inputMode="url" autoComplete="url" placeholder="https://example.com"
        aria-invalid={field.invalid} aria-describedby={field.describedBy}
        className="min-h-[44px]" value={value} onChange={(e: ChangeEvent<HTMLInputElement>): void => onChange(e.target.value)} />
    </div>
  );
}

export function CommentTextField({ id, value, onChange, field }: FieldProps): JSX.Element {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Comment</Label>
      <Textarea id={id} data-testid={id} rows={4} value={value}
        aria-invalid={field.invalid} aria-describedby={field.describedBy}
        onChange={(e: ChangeEvent<HTMLTextAreaElement>): void => onChange(e.target.value)} />
    </div>
  );
}

export const COMMENT_NEEDS_TEXT: string = 'Write the comment first.';
export const COMMENT_NEEDS_AUTHOR: string = 'Your name has not loaded yet, so a comment could not be signed.';

/** What New comment says it will do, signed by `author` when known. */
export function commentDescription(author: string | null): string {
  return author === null ? 'On the selected text, or the word at the cursor.' : `On the selected text, or the word at the cursor, signed ${author}.`;
}

/** The comment `text` becomes, signed by `author`, with an id and date from the environment. */
export function newComment(author: string, text: string, environment: RibbonEnvironment): CommentValue {
  return { id: environment.newCommentId(), author, date: environment.now(), text: text.trim(), resolved: false };
}
