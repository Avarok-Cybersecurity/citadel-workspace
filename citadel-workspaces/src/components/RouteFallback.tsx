import { Conduit } from '@/components/loading/Conduit';

/** Shown while a page's code is on its way. No words: most pages are there before anyone could read them. */
export function RouteFallback(): JSX.Element {
  return (
    <div aria-busy="true" className="flex min-h-dvh items-center justify-center bg-background">
      <Conduit place="screen" says="Loading" words="spoken" detail={null} progress={null} failed={false} actions={null} actionsWhenLong={null} />
    </div>
  );
}
