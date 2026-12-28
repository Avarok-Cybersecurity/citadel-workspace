/**
 * The one-time code, for typing into the terminal that asked (sign-in-with-citadel.md §1 step 3, §9).
 * It is shown on the page that proved the identity, so nothing carries it anywhere, and only the
 * terminal that printed these three words can use it.
 */
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCopyToClipboard, type CopyToClipboard } from '@/hooks/use-copy-to-clipboard';

export function CodeScreen({ code, words, machine }: {
  code: string; words: readonly [string, string, string]; machine: string | null;
}): JSX.Element {
  const { copied, copy }: CopyToClipboard = useCopyToClipboard();
  return (
    <section aria-labelledby="sign-in-code-title" className="space-y-4" data-testid="sign-in-code-screen">
      <h2 id="sign-in-code-title" className="text-lg font-semibold" data-testid="sign-in-code-where">
        {machine === null ? 'Type this in the terminal that is waiting' : <>Type this in the terminal on <span className="break-words font-mono">{machine}</span></>}
      </h2>
      <div className="flex flex-col items-center gap-4 rounded-md border border-border p-4 sm:p-6">
        <output className="select-all whitespace-nowrap font-mono text-[36px] font-bold leading-none tracking-wider sm:text-[48px]" data-testid="sign-in-code">{code}</output>
        <Button type="button" className="h-[44px] w-full gap-2 sm:w-auto sm:min-w-[180px]" onClick={() => void copy(code)} data-testid="sign-in-code-copy">
          {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy code'}
        </Button>
      </div>
      <p className="text-sm">
        It is the terminal showing the words <strong className="font-semibold" data-testid="sign-in-code-words">{words.join(' ')}</strong>.
      </p>
      <p className="text-sm text-muted-foreground" data-testid="sign-in-code-warning">
        The code works once, for ten minutes, and only there. Never give it to anyone: nobody from Avarok will ask you for it.
      </p>
    </section>
  );
}
