import { useState, type JSX } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * The control plane issues a 64-hex-character code. Shown in groups of eight so it
 * can be read back and checked by eye; the Copy button always copies it raw.
 */
function groupClaimCode(code: string): string {
  return /^[0-9a-f]{64}$/.test(code) ? (code.match(/.{8}/g) ?? [code]).join(' ') : code;
}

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
          className="min-w-0 flex-1 select-all break-all rounded-lg border border-border bg-background px-4 py-3 font-mono text-lg tracking-wider text-foreground"
        >
          {groupClaimCode(claimCode)}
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
