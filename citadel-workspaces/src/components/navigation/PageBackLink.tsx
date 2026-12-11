import { ArrowLeft } from 'lucide-react';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';

/**
 * A page's own way back, for pages outside the workspace shell. An installed app (display-mode
 * standalone) has no browser Back button, so without this a page opened from inside the app was
 * a dead end until the app was restarted (the agent page on an iPhone, 2026-12).
 *
 * Back means where the person came from, when they came from inside the app: a page opened from
 * the workspace returns to it. Opened directly (a link from the tray, a fresh tab), there is no
 * such history, and it goes to `fallback`.
 */
export function PageBackLink({ label, fallback }: { label: string; fallback: string }): JSX.Element {
  const navigate: NavigateFunction = useNavigate();
  const { key } = useLocation();
  // React Router keys the first entry of a session 'default': nothing in this app precedes it.
  const cameFromApp: boolean = key !== 'default';
  return (
    <button
      type="button"
      data-testid="page-back"
      onClick={(): void => { if (cameFromApp) void navigate(-1); else void navigate(fallback); }}
      // px: the root is 14px, so rem sizes fall short of a 44px target.
      className="inline-flex min-h-[44px] items-center gap-2 rounded-md px-2 text-sm font-medium text-primary-accent hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );
}
