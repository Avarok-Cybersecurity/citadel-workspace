/**
 * The pop-up's frame: the shared network background, this workspace's real host (the page is
 * served on it, D2, so what the bar says is what the browser's address bar says), one card, and
 * the footnote on what the app gets and for how long.
 */
import type { ReactNode } from 'react';
import { LazyNetworkBackground } from '@/components/ui/lazy-network-background';

export interface ConsentFrameProps {
  /** `location.host` of this page: the workspace being signed in to. */
  readonly host: string;
  readonly children: ReactNode;
}

function LockIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

export function ConsentFrame({ host, children }: ConsentFrameProps): JSX.Element {
  return (
    <div className="relative isolate flex min-h-dvh flex-col bg-background text-foreground">
      <LazyNetworkBackground density={0.8} quietColumnPx={440} className="fixed" />
      <header className="flex items-center justify-center px-[16px] pt-[16px]">
        <p
          className="inline-flex max-w-full items-center gap-[8px] rounded-full border border-border bg-card/80 px-[14px] py-[6px] font-mono text-[13px] backdrop-blur"
          data-testid="consent-host"
        >
          <span className="text-success-emphasis"><LockIcon /></span>
          <span className="sr-only">Signing in to </span>
          <strong className="truncate font-medium">{host}</strong>
        </p>
      </header>
      {/* Under 360px the margins give way, so the human check's fixed 300px widget stays inside the card. */}
      <main className="flex flex-1 flex-col items-center justify-center px-[10px] py-[20px] min-[360px]:px-[16px]">
        <div className="w-full max-w-[440px] rounded-[18px] border border-border bg-card/90 p-[16px] shadow-xl min-[360px]:p-[24px] backdrop-blur-xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95">
          {children}
        </div>
        <p className="mt-[14px] max-w-[440px] text-center text-[12px] leading-[1.5] text-muted-foreground">
          Identity signed post-quantum (ML-DSA-65) by this workspace. Access lasts 10 minutes at a time.
        </p>
      </main>
    </div>
  );
}
