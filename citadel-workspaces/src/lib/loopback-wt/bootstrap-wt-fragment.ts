/**
 * Imported FIRST by main.tsx, so it runs before any other module reads the address: the
 * `#wt=` link is taken out of the address bar and history before the app, its router, telemetry
 * or a bug report can see it (wt-fragment.ts).
 */
import { takeWtLinkFromAddress } from './wt-fragment';
import { keepWtLink } from './wt-link';

if (typeof window !== 'undefined') {
  keepWtLink(takeWtLinkFromAddress({
    hash: window.location.hash,
    pathname: window.location.pathname,
    search: window.location.search,
    replace: (url: string): void => window.history.replaceState(window.history.state, '', url),
  }));
}
