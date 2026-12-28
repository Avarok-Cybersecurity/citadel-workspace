import { WifiOff, Wifi } from 'lucide-react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { RetryStatus } from '@/components/reconnect/RetryStatus';
import { UpdateSurfaceRow } from '@/components/update/UpdateSurfaceRow';
import type { LinkNotice, TopNotice } from '@/lib/reconnect/top-notice';
import { cn } from '@/lib/utils';
import { useTopNotice } from './use-top-notice';

const ROW: string = 'px-4 py-2 text-sm font-medium';
/** Not red: a lost connection is a condition to inform about, not an error the user caused or can fix. */
const MUTED: string = cn(ROW, 'bg-muted text-foreground border-b border-surface');
/** Foreground, not --primary-foreground: this is a tint over the page, and white on it measured 1.27:1 in light. */
const TINTED: string = cn(ROW, 'bg-primary/15 text-foreground border-b border-primary/30');
const LINE: string = 'flex items-center justify-center gap-2';

/** Announced to screen readers without interrupting, which is right for a change in ambient condition. */
function Said({ testId, className, icon, children }: { testId: string; className: string; icon: JSX.Element; children: string }): JSX.Element {
  return <div role="status" aria-live="polite" data-testid={testId} className={`${LINE} ${className}`}>{icon}<span>{children}</span></div>;
}
const OFF: JSX.Element = <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />;
const ON: JSX.Element = <Wifi className="h-4 w-4 shrink-0" aria-hidden="true" />;

function LinkDetail({ detail }: { detail: LinkNotice }): JSX.Element {
  const small: string = 'text-xs font-normal text-muted-foreground';
  return detail.kind === 'retry' ? <RetryStatus progress={detail.progress} className={small} /> : <p className={`text-center ${small}`}>{detail.message}</p>;
}

/** Exactly one row, whatever is wrong or new (lib/reconnect/top-notice.ts decides which). */
function NoticeRow({ notice }: { notice: TopNotice }): JSX.Element | null {
  switch (notice.kind) {
    case 'none': return null;
    case 'offline':
      return (
        <div className={MUTED}>
          {/* What is true offline: the agent keeps a direct message and sends it by itself. Anything else that
              is refused says so in its own bubble, with Retry. The detail is beside the live region, not in
              it, so each retry is not read out as the whole notice again. */}
          <Said testId="offline-banner" className="" icon={OFF}>You’re offline. Direct messages send when you’re back.</Said>
          {notice.detail !== null && <LinkDetail detail={notice.detail} />}
        </div>
      );
    case 'back-online': return <Said testId="reconnected-banner" className={TINTED} icon={ON}>Back online.</Said>;
    case 'update': return <UpdateSurfaceRow surface={notice.surface} />;
    case 'server': {
      const row: Omit<Parameters<typeof Said>[0], 'testId'> = { className: MUTED, icon: OFF, children: notice.message };
      return notice.cause === 'reconnecting' ? <Said testId="server-reconnecting-banner" {...row} /> : <Said testId="server-restarting-banner" {...row} />;
    }
    case 'retry': return <RetryStatus progress={notice.progress} className={MUTED} />;
  }
}

/**
 * Tell the user when the device has lost connectivity.
 *
 * This matters more once the app is installed than it does in a tab. A PWA
 * launched from the home screen has no browser chrome, so there is nothing to
 * reveal that the network dropped — the app simply stops working, and a failure
 * to reach the workspace looks identical to the app being broken.
 *
 * Deliberately a persistent banner rather than a toast: being offline is a
 * STATE, not an event. A toast that has already faded cannot answer "why is
 * nothing loading?" thirty seconds later.
 */
export function OfflineBanner(): JSX.Element | null {
  const notice: TopNotice = useTopNotice();
  const ref: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  // The agent itself is not this strip's: a lost or unreachable agent is the pill under the header
  // and then the connection dialog (connection/AgentConnectionPill.tsx, owner-approved 2026-12-13).
  const showing: boolean = notice.kind !== 'none';

  // Publish the notice's real height so the layout can make room for it. It is
  // `fixed`, so it took no space and covered the first ~36px of BOTH the sidebar
  // and the content pane — the header is h-14 and main is pt-14, so the banner's
  // top-14 lands exactly where content begins. Measured rather than hardcoded
  // because the copy wraps to two lines at 375px.
  useLayoutEffect(() => {
    const root: HTMLElement = document.documentElement;
    const el: HTMLDivElement | null = ref.current;
    // `--offline-banner-bottom` is where the strip ends on screen, header included: a full-screen
    // dialog (TermsAcceptanceModal on a phone) starts there instead of under the strip.
    const clear = (): void => {
      root.style.removeProperty('--offline-banner-height');
      root.style.removeProperty('--offline-banner-bottom');
    };
    if (!showing || !el) {
      clear();
      return;
    }
    const publish = (): void => {
      root.style.setProperty('--offline-banner-height', `${el.offsetHeight}px`);
      root.style.setProperty('--offline-banner-bottom', `${el.getBoundingClientRect().bottom}px`);
    };
    publish();
    const observer: ResizeObserver = new ResizeObserver(publish);
    observer.observe(el);
    return (): void => {
      observer.disconnect();
      clear();
    };
  }, [showing]);

  if (!showing) return null;

  return (
    <div
      ref={ref}
      className={[
        // Below the header, not over it. At z-100 anchored to top-0 this covered
        // the whole 56px bar — taking the sidebar toggle, workspace switcher,
        // notifications and account menu with it, at the exact moment it was
        // telling the user something was wrong.
        //
        // But z-40 put it UNDER every full-screen surface that appears while
        // offline: the opaque z-50 workspace loader, the z-[100] LoadingModal
        // and the auth modals. The one explanation of why nothing is loading was
        // painted over by the thing that was not loading. top-14 is what keeps
        // the header clear, so the z-index is free to go above them — a 36px
        // strip below the header cannot swallow a control the way top-0 did.
        // The offset follows whether a header exists: AppLayout publishes
        // `--app-header-height` while it is mounted, and the landing page —
        // which has no header and IS the offline cold-start screen — leaves it
        // unset, so the strip sits at the top there instead of floating over
        // the hero.
        //
        // z-banner on the app's one scale (tailwind.config.ts zIndex): above the
        // loaders and outage pages it explains, below what the person opens. Above
        // those too, it covered the phone's open drawer and a just-tapped tooltip.
        //
        // `--app-top` (lib/pwa/keyboard-inset.ts) is where the visible part of the page begins: iOS
        // pans the visual viewport down to a focused field, and a strip at the layout top would be
        // off screen above it. Unset (no keyboard, or a browser that resizes instead), it is 0.
        'fixed inset-x-0 top-[calc(var(--app-top,0px)+var(--app-header-height,0px))] z-banner flex flex-col',
      ].join(' ')}
    >
      <NoticeRow notice={notice} />
    </div>
  );
}
