/**
 * Opens the bug reporter when anything asks (lib/bug-report/request.ts): the short form from the
 * account menu, the one with the failure's details from a notice. A dialog's code is fetched on its first open, so it costs the landing page nothing.
 */
import { useSyncExternalStore } from 'react';
import { lazyDialog } from '@/components/lazy-dialog';
import { MENU_SURFACE, bugReportRequest, type BugReportRequest } from '@/lib/bug-report/request';
import type { BugReportDialogProps } from './BugReportDialog';
import type { ReportABugDialogProps } from './ReportABugDialog';

const BugReportDialog: (props: BugReportDialogProps) => JSX.Element | null = lazyDialog(
  (): Promise<React.ComponentType<BugReportDialogProps>> => import('./BugReportDialog').then((m) => m.BugReportDialog),
  (props: BugReportDialogProps): boolean => props.request !== null,
);

const ReportABugDialog: (props: ReportABugDialogProps) => JSX.Element | null = lazyDialog(
  (): Promise<React.ComponentType<ReportABugDialogProps>> => import('./ReportABugDialog').then((m) => m.ReportABugDialog),
  (props: ReportABugDialogProps): boolean => props.open,
);

export function BugReportHost(): JSX.Element {
  const request: BugReportRequest | null = useSyncExternalStore(bugReportRequest.subscribe, bugReportRequest.get);
  const close = (): void => bugReportRequest.set(null);
  const fromMenu: boolean = request?.surface === MENU_SURFACE;
  return (
    <>
      <BugReportDialog request={fromMenu ? null : request} onClose={close} />
      <ReportABugDialog open={fromMenu} opener={request?.opener} onClose={close} />
    </>
  );
}
