/**
 * What the boundary an app runs in (AppBoundary.tsx) gives what starts it: how a failure that is
 * not a render error reaches its screen -- its worker or frame stopped (use-placed-app.ts
 * `useRuntimeMount`), its glue binding stopped (use-glue-binding.ts) -- and the close of its last
 * instance, which outlives a "Reload app" so the next instance starts only after it.
 */
import { createContext, useContext, useRef, type MutableRefObject } from 'react';

export type ReportAppFailure = (failure: unknown) => void;

/** A stop the host already put into words for a member: shown as it is, not as a generic error. */
export class AppStopped extends Error {
  /** `ran`: whether the app had started; one that had not could not be loaded. */
  constructor(why: string, readonly ran: boolean) {
    super(why);
    this.name = 'AppStopped';
  }
}

export interface AppRun {
  readonly report: ReportAppFailure;
  /** Starts the app anew, once its last instance closed. */
  readonly restart: () => void;
  /** Settles when the app's last instance has closed; the next one waits for it. */
  readonly closed: MutableRefObject<Promise<void>>;
}

export const AppRunContext: React.Context<AppRun | null> = createContext<AppRun | null>(null);

const outside: ReportAppFailure = (failure: unknown): void => {
  console.error('[apps] an app failed outside an AppBoundary, so no error screen can show it', failure);
};

const nowhere = (): void => {
  console.error('[apps] an app outside an AppBoundary cannot be started anew');
};

/**
 * The run of the boundary this app is in. Every app is started inside one (a source check holds
 * the mount sites to it); one started outside cannot reach a screen, so its failure is logged, and
 * its close is waited on only for as long as the component that started it lives.
 */
export function useAppRun(): AppRun {
  const own: MutableRefObject<Promise<void>> = useRef<Promise<void>>(Promise.resolve());
  const run: AppRun | null = useContext(AppRunContext);
  return run ?? { report: outside, restart: nowhere, closed: own };
}
