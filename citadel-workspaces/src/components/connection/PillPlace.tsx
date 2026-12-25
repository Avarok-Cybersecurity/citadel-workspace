/**
 * Where the small pills sit (the agent's, "Allow access", "Updated"): centred under the page's
 * header and banners, with a 12px gap above and below that is this place's own padding.
 *
 * It publishes its height, gaps included, as `--agent-pill-room`. A page with no app header (the
 * first screen, /agent, the legal pages, /device-settings, /sign-in, /create, not-found) pads its
 * top by `--page-top-room` (index.css), which adds it, so the pill takes room in the flow instead of
 * sitting on the page's own header and Back link. Inside the app shell the page pads by
 * `--shell-top-room`, which adds it too.
 */
import { useRef, type ReactNode, type RefObject } from 'react';
import { usePublishedHeight } from '@/hooks/use-published-height';

const PLACE: string = 'pointer-events-none fixed inset-x-0 z-banner flex justify-center py-[12px] [&>*]:pointer-events-auto ' +
  'top-[calc(var(--app-top,0px)+var(--app-header-height,0px)+var(--offline-banner-height,0px))]';

export function PillPlace({ children }: { children: ReactNode }): JSX.Element {
  const place: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  usePublishedHeight(place, true, '--agent-pill-room');
  return <div ref={place} data-testid="pill-place" className={PLACE}>{children}</div>;
}
