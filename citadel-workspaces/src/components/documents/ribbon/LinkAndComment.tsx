/**
 * Insert › Links and Comments: Link (InsertLink over the selection, or the address inserted as
 * linked text), Remove Link, and New Comment, anchored on the selection or the word at the
 * caret and signed with the signed-in person's name.
 */
import { useState } from 'react';
import { Link, MessageSquarePlus, Unlink } from 'lucide-react';
import { linkTarget, type LinkTarget } from './link-target';
import { RibbonButton } from './RibbonButton';
import { RibbonDialog, type FieldState } from './RibbonDialog';
import { useRibbon, type Ribbon } from './ribbon-context';
import { COMMENT_NEEDS_AUTHOR, COMMENT_NEEDS_TEXT, CommentTextField, commentDescription, LinkAddressField, newComment } from './form-fields';

export function LinkControls(): JSX.Element {
  const { run }: Ribbon = useRibbon();
  const [address, setAddress] = useState<string>('');
  const target: LinkTarget = linkTarget(address);
  return (
    <>
      <RibbonDialog testId="ribbon-insert-link" label="Link" icon={Link} text="Link" shortcut={{ key: 'K' }} title="Insert link"
        description="Links the selected text, or inserts the address as a link at the cursor." submitLabel="Insert link"
        invalid={target.ok ? null : target.reason} dirty={address.trim() !== ''} onDiscard={(): void => setAddress('')}
        onSubmit={(): void => { if (target.ok) { setAddress(''); void run({ name: 'insertLink', href: target.href }, 'insert the link'); } }}>
        {(field: FieldState): JSX.Element => <LinkAddressField id="ribbon-link-address" value={address} onChange={setAddress} field={field} />}
      </RibbonDialog>
      <RibbonButton testId="ribbon-remove-link" label="Remove link" icon={Unlink}
        onPress={(): void => { void run({ name: 'removeLink' }, 'remove the link'); }} />
    </>
  );
}

export function CommentControl({ author }: { author: string | null }): JSX.Element {
  const { run, environment }: Ribbon = useRibbon();
  const [text, setText] = useState<string>('');
  return (
    <RibbonDialog testId="ribbon-insert-comment" label="New comment" icon={MessageSquarePlus} text="Comment" title="New comment"
      description={commentDescription(author)} submitLabel="Comment"
      unavailable={author === null ? COMMENT_NEEDS_AUTHOR : null}
      invalid={text.trim() === '' ? COMMENT_NEEDS_TEXT : null} dirty={text.trim() !== ''} onDiscard={(): void => setText('')}
      onSubmit={(): void => {
        if (author === null) return;
        setText('');
        void run({ name: 'insertComment', comment: newComment(author, text, environment) }, 'add the comment');
      }}>
      {(field: FieldState): JSX.Element => <CommentTextField id="ribbon-comment-text" value={text} onChange={setText} field={field} />}
    </RibbonDialog>
  );
}
