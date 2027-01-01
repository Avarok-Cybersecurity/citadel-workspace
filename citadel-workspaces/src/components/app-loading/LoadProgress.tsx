/**
 * The loading indicator every app's pane uses: what is happening in words, the loader, and the
 * measured detail. It fills only when the stage has an honest fraction (a download of known size).
 */
import { Conduit } from '@/components/loading/Conduit';
import { loadingView, type LoadStage, type LoadingView } from '@/lib/app-loading/load-stage';

interface LoadProgressProps {
  /** The app's name as people know it: "Citadel Docs". */
  appName: string;
  stage: LoadStage;
}

export function LoadProgress({ appName, stage }: LoadProgressProps): JSX.Element {
  const view: LoadingView = loadingView(appName, stage);
  return (
    <div data-testid="app-loading-progress" data-stage={stage.kind}>
      <Conduit place="panel" says={view.label} words="drawn" detail={view.detail} progress={view.fraction} failed={false} actions={null} actionsWhenLong={null} />
    </div>
  );
}
