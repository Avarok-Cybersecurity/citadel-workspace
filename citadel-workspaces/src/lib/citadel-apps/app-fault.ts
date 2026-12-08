/**
 * A failure an app's own code did not handle, named by the app it belongs to, so the boundary that
 * runs that app (components/office/app-zone/boundary) can take it as its own when it surfaces as an
 * unhandled rejection: a refused port call, a host bridge that closed. Nothing else is claimed.
 */
export class AppFault extends Error {
  constructor(readonly appId: string, message: string) {
    super(message);
    this.name = 'AppFault';
  }
}

/** Who may uninstall an install: the member who installed it, or one who manages the workspace's apps. */
export function mayUninstall(installedBy: string, me: string, managesApps: boolean): boolean {
  return installedBy === me || managesApps;
}
