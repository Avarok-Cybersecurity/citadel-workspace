/**
 * The one boundary every Citadel App is started inside (AppZone, AppTabPane, AppPagePane, a chat's
 * Calendar, the Calendar's background and settings): whatever goes wrong in the app -- a render
 * error, its worker or binding stopping, an unhandled rejection of its own (`AppFault`, e.g. a port
 * refused because its host closed) -- shows that app's error screen in its place (AppErrorScreen)
 * and nothing else. "Reload app" remounts the app with fresh state, once its last instance closed. An app with no surface of its
 * own (the Calendar's background work) has nowhere to show a screen: it stops and says so in the log.
 */
import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { AppFault } from '@/lib/citadel-apps/app-fault';
import type { AppZoneEnvironment } from '../app-zone-environment';
import { AppRunContext, type AppRun } from './app-failure';
import { AppErrorScreen } from './AppErrorScreen';
import { uninstallChoice, type Uninstall } from './uninstall-choice';

/** Whether the app has a place on screen to show its error in. */
export type FailureSurface = 'visible' | 'background';

interface CoreProps {
  readonly appId: string;
  readonly name: string;
  readonly surface: FailureSurface;
  readonly uninstall: Uninstall | null;
  readonly children: ReactNode;
}

interface CoreState {
  readonly failure: Error | null;
  /** Bumped by "Reload app", so the app's subtree mounts again from nothing. */
  readonly generation: number;
}

const asError = (failure: unknown): Error => (failure instanceof Error ? failure : new Error(String(failure)));

export class AppBoundaryCore extends Component<CoreProps, CoreState> {
  state: CoreState = { failure: null, generation: 0 };

  static getDerivedStateFromError(error: unknown): Partial<CoreState> {
    return { failure: asError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[apps] ${this.props.name} failed to render`, error, info.componentStack);
  }

  componentDidMount(): void {
    window.addEventListener('unhandledrejection', this.claim);
  }

  componentWillUnmount(): void {
    window.removeEventListener('unhandledrejection', this.claim);
  }

  /** Stable for the boundary's life, so what reads it never re-runs for it. */
  readonly report = (failure: unknown): void => {
    console.error(`[apps] ${this.props.name} stopped`, failure);
    this.setState({ failure: asError(failure) });
  };

  private readonly claim = (event: PromiseRejectionEvent): void => {
    const reason: unknown = event.reason;
    if (!(reason instanceof AppFault) || reason.appId !== this.props.appId) return;
    event.preventDefault();
    this.report(reason);
  };

  private readonly reload = (): void => {
    this.setState((s: CoreState): CoreState => ({ failure: null, generation: s.generation + 1 }));
  };

  /** Kept across "Reload app": the instance the screen replaced closes before the next one starts. */
  private readonly run: AppRun = { report: this.report, restart: this.reload, closed: { current: Promise.resolve() } };

  render(): ReactNode {
    const { failure, generation } = this.state;
    if (failure !== null && this.props.surface === 'background') return null;
    if (failure !== null) return <AppErrorScreen name={this.props.name} failure={failure} onReload={this.reload} uninstall={this.props.uninstall} />;
    return (
      <AppRunContext.Provider value={this.run}>
        <Fragment key={generation}>{this.props.children}</Fragment>
      </AppRunContext.Provider>
    );
  }
}

interface AppBoundaryProps {
  readonly env: Pick<AppZoneEnvironment, 'me' | 'managesApps' | 'data'>;
  readonly install: AppInstall;
  readonly name: string;
  readonly surface: FailureSurface;
  readonly children: ReactNode;
}

export function AppBoundary({ env, install, name, surface, children }: AppBoundaryProps): JSX.Element {
  return <AppBoundaryCore appId={install.app_id} name={name} surface={surface} uninstall={uninstallChoice(env, install)}>{children}</AppBoundaryCore>;
}
