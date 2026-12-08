/**
 * How a running app's failure that is not a render error reaches the boundary that runs it
 * (AppBoundary.tsx): its worker or frame stopped (use-placed-app.ts `useRuntimeMount`), its glue
 * binding stopped (use-glue-binding.ts). Each is shown on that app's error screen, over that app only.
 */
import { createContext, useContext } from 'react';

export type ReportAppFailure = (failure: unknown) => void;

/** A stop the host already put into words for a member: shown as it is, not as a generic error. */
export class AppStopped extends Error {
  constructor(why: string) {
    super(why);
    this.name = 'AppStopped';
  }
}

export const AppFailureContext: React.Context<ReportAppFailure | null> = createContext<ReportAppFailure | null>(null);

/**
 * The reporter of the boundary this app runs in. Every app is started inside one (a source check
 * holds the mount sites to it); one started outside cannot reach a screen, so its failure is logged.
 */
export function useAppFailure(): ReportAppFailure {
  const report: ReportAppFailure | null = useContext(AppFailureContext);
  return report ?? outside;
}

const outside: ReportAppFailure = (failure: unknown): void => {
  console.error('[apps] an app failed outside an AppBoundary, so no error screen can show it', failure);
};
