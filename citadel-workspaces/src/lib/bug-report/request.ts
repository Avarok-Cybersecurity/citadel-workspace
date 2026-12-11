/**
 * A request to open the bug reporter, from anywhere: a route's "Report this problem", the account
 * menu, the crash page. One store, answered by BugReportHost, so a caller needs no dialog code.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

/** The surface of a report nobody's failure led to: the person opened it from the account menu. */
export const MENU_SURFACE: string = 'menu';

export interface BugReportRequest {
  /** The surface it was opened from, or MENU_SURFACE. MENU_SURFACE opens the short form (ReportABugDialog). */
  readonly surface: string;
  /** Where the focus goes when the reporter closes: the control that opened it, when it outlives it. */
  readonly opener?: HTMLElement;
}

export const bugReportRequest: ValueStore<BugReportRequest | null> = createValueStore<BugReportRequest | null>('bug-report-request', null);

export const requestBugReport = (surface: string, opener?: HTMLElement): void => bugReportRequest.set({ surface, opener });
