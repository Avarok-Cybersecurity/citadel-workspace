import { AlertTriangle, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { reloadIntoTheNewBuild } from '@/lib/pwa/watch-tab-staleness';
import { dismissedAgentVersion } from '@/lib/update/agent-side';
import { incompatibleWords, type Incompatible, type IncompatibleAction } from '@/lib/update/compat-words';
import type { UpdateSurface } from '@/lib/update/update-surface';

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
  return <Button size="sm" variant="secondary" data-testid="update-incompatible-reload" className="max-sm:min-h-[44px]" onClick={(): void => { void reloadIntoTheNewBuild(); }}>Reload</Button>;
}

type AgentSurface = Extract<UpdateSurface, { kind: 'agent-download' | 'incompatible' }>;

/**
 * The two update rows that are about the agent alone: a newer agent this computer installs by
 * hand, and a page and an agent that do not match with nothing newer to load. Each says one thing
 * and offers at most one thing to do.
 */
export function UpdateAgentRow({ surface }: { surface: AgentSurface }): JSX.Element {
  if (surface.kind === 'agent-download') {
    return (
      <div role="status" aria-live="polite" data-testid="update-agent-download" className={ROW}>
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span><strong className="font-semibold">Citadel Agent {surface.version} is available</strong>. Download it, then open it to install.</span>
        <DownloadLink version={surface.version} url={surface.downloadUrl} testId="agent-update-download" />
        <Button size="sm" variant="ghost" data-testid="update-later" className="max-sm:min-h-[44px]" onClick={(): void => dismissedAgentVersion.set(surface.version)}>Later</Button>
      </div>
    );
  }
  const said: Incompatible = incompatibleWords(surface.facts);
  return (
    <div role="alert" data-testid="update-incompatible" data-action={said.action.kind} className={ROW}>
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{said.text}</span>
      <Action action={said.action} />
    </div>
  );
}
