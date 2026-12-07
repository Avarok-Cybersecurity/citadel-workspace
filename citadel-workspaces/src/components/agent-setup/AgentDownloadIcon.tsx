import { Download, Zap } from 'lucide-react';

/** "Download^lightning": the download glyph with a small bolt at its top right, like an exponent. */
export function AgentDownloadIcon(): JSX.Element {
  return (
    <span className="relative inline-flex h-5 w-5" aria-hidden="true">
      <Download className="h-5 w-5" />
      <Zap className="absolute -right-1.5 -top-1.5 h-[11px] w-[11px] fill-current" strokeWidth={2.5} />
    </span>
  );
}
