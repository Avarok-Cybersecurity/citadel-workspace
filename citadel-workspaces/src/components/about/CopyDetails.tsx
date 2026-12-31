import { useId, useRef, useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';

/**
 * The page as text, for whoever helps. What is copied is what is shown: the text is taken once,
 * when it is first shown or copied, and the live figures do not change it underneath.
 */
export function CopyDetails({ read }: { read: () => string }): JSX.Element {
  const [text, setText] = useState<string | null>(null);
  const { copied, copy } = useCopyToClipboard();
  const textId: string = useId();
  const shown: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const onCopy = async (): Promise<void> => {
    const now: string = text ?? read();
    setText(now);
    // Refused by the browser (the toast says so): the text is selected, one key from copied.
    if (!(await copy(now)) && shown.current !== null) window.getSelection()?.selectAllChildren(shown.current);
  };
  const onShow = (): void => setText(text === null ? read() : null);
  return (
    <div className="space-y-[10px] border-t border-border pt-[14px]">
      <div className="flex flex-wrap items-center gap-[8px]">
        <Button variant="secondary" className="min-h-[44px]" onClick={(): void => { void onCopy(); }} data-testid="about-copy">Copy details</Button>
        <Button variant="ghost" className="min-h-[44px]" onClick={onShow} aria-expanded={text !== null} aria-controls={textId} data-testid="about-show">{text === null ? 'Show what is copied' : 'Hide'}</Button>
        <span role="status" className="text-[13px] text-muted-foreground">{copied ? 'Copied' : ''}</span>
      </div>
      <div id={textId} ref={shown}>
        {text !== null && <pre className="whitespace-pre-wrap break-words rounded-[8px] border border-border bg-muted/40 p-[10px] font-mono text-[12px]" data-testid="about-details">{text}</pre>}
      </div>
    </div>
  );
}
