import { AlertTriangle, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { reloadIntoTheNewBuild } from '@/lib/pwa/watch-tab-staleness';
import { getDeployNotice } from '@/lib/pwa/deploy-notice';
import { dismissedAgentVersion } from '@/lib/update/agent-side';
import { startUpdate } from '@/lib/update/start-update';
import type { IncompatibleAction } from '@/lib/update/compat-words';
import type { UpdateSurface } from '@/lib/update/update-surface';
import { UpdateOfferBanner } from './UpdateOfferBanner';

const ROW: string = 'flex min-h-[44px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-[6px] text-sm bg-muted text-foreground border-b border-surface';

function DownloadLink({ version, url, testId }: { version: string; url: string; testId: string }): JSX.Element {
  return (
    <Button size="sm" variant="secondary" className="max-sm:min-h-[44px]" asChild>
      <a href={url} target="_blank" rel="noopener noreferrer" data-testid={testId}>
        Download {version}<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </Button>
  );
}

function Action({ action }: { action: IncompatibleAction }): JSX.Element | null {
  if (action.kind === 'wait') return null;
  if (action.kind === 'download') return <DownloadLink version={action.version} url={action.url} testId="update-incompatible-download" />;
  return <Button size="sm" variant="secondary" data-testid="update-incompatible-reload" className="max-sm:min-h-[44px]" onClick={reloadIntoTheNewBuild}>Reload</Button>;
}

/**
 * The update surface, drawn: exactly one row in the banner stack, whatever is newer
 * (lib/update/update-surface.ts decides which). Nothing for `none`.
 */
export function UpdateSurfaceRow({ surface }: { surface: UpdateSurface }): JSX.Element | null {
  switch (surface.kind) {
    case 'none':
      return null;
    case 'offer': {
      const agentOnly: string | null = surface.page === null && !surface.required && surface.agent !== null ? surface.agent.version : null;
      return (
        <UpdateOfferBanner page={surface.page} agent={surface.agent} onPress={(): void => { startUpdate(); }}
          onLater={agentOnly === null ? undefined : (): void => dismissedAgentVersion.set(agentOnly)} />
      );
    }
    case 'running':
      // The press's own view; what was pressed is in the progress, and Try again reads what is left.
      return <UpdateOfferBanner page={getDeployNotice()?.reason ?? null} agent={null} onPress={(): void => { startUpdate(); }} />;
    case 'agent-download':
      return (
        <div role="status" aria-live="polite" data-testid="update-agent-download" className={ROW}>
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span><strong className="font-semibold">Citadel Agent {surface.version} is available</strong>. Download it, then open it to install.</span>
          <DownloadLink version={surface.version} url={surface.downloadUrl} testId="agent-update-download" />
          <Button size="sm" variant="ghost" data-testid="update-later" className="max-sm:min-h-[44px]" onClick={(): void => dismissedAgentVersion.set(surface.version)}>Later</Button>
        </div>
      );
    case 'incompatible':
      return (
        <div role="alert" data-testid="update-incompatible" data-action={surface.action.kind} className={ROW}>
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{surface.text}</span>
          <Action action={surface.action} />
        </div>
      );
  }
}
