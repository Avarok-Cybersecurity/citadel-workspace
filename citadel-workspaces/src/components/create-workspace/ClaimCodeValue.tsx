import { Fragment, useState, type JSX } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { claimCodeGroups } from '@/lib/onboarding/claim-code';

type CopyState = 'idle' | 'copied' | 'failed';

/** A claim code to read or copy, and whether copying worked. */
export function ClaimCodeValue({ claimCode }: { readonly claimCode: string }): JSX.Element {
  const [copy, setCopy] = useState<CopyState>('idle');

  const copyCode = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(claimCode);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
        <code
          data-testid="claim-code"
          aria-label="Claim code"
          className="min-w-0 flex-1 select-all break-words rounded-lg border border-border bg-background px-4 py-3 font-mono text-lg tracking-wider text-foreground"
        >
          {/* Set apart by a margin, never by a character: what is selected here is pasted as it is. */}
          {claimCodeGroups(claimCode).map((group: string, i: number): JSX.Element => <Fragment key={i}>{i > 0 && <wbr />}<span className="mr-3 last:mr-0">{group}</span></Fragment>)}
        </code>
        <Button type="button" variant="outline" size="lg" onClick={() => { void copyCode(); }} className="h-11 gap-2" data-testid="claim-code-copy">
          {copy === 'copied' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copy === 'copied' ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p role="status" className="min-h-6 text-sm text-muted-foreground">
        {copy === 'copied' && 'Copied to the clipboard.'}
        {copy === 'failed' && 'Could not copy automatically. Select the code and copy it by hand.'}
      </p>
    </>
  );
}
