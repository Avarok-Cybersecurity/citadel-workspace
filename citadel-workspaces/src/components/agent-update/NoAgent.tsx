import { useState } from 'react';
import { Download, Laptop } from 'lucide-react';
import { AgentSetup } from '@/components/agent-setup/AgentSetup';
import { chipAudience } from '@/components/agent-setup/chip-audience';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import routePaths from '@/app-route-paths.json';

/** Both tabs when no agent answers: the existing install steps, under the sentence that says why they are here. */
export function NoAgent(): JSX.Element {
  // A phone has no agent to install: the page says where to get the desktop app instead.
  if (chipAudience(navigator) === 'a-computer') return <ForAComputer />;
  return (
    <section aria-labelledby="agent-missing-title" className="space-y-4" data-testid="agent-missing">
      <div className="flex items-start gap-3">
        <Download className="mt-0.5 h-5 w-5 shrink-0 text-primary-accent" aria-hidden="true" />
        <div>
          <h2 id="agent-missing-title" className="text-lg font-semibold">Install the Citadel Agent to see its version and updates</h2>
          <p className="text-sm text-muted-foreground">
            This page talks to the Citadel Agent running on this computer, and none answered. If it is installed but older than
            0.8.7, installing the current one adds update checks.
          </p>
        </div>
      </div>
      <AgentSetup layout="full" navigatorRef={navigator} />
    </section>
  );
}

/** The agent page on a phone: the desktop app is for later, on a computer, at this page's address. */
function ForAComputer(): JSX.Element {
  const copy: typeof AGENT_SETUP_COPY.phonePage = AGENT_SETUP_COPY.phonePage;
  const link: string = `${window.location.origin}${routePaths.agent}`;
  const [copied, setCopied] = useState<boolean>(false);
  const copyLink = (): void => {
    navigator.clipboard.writeText(link).then(
      (): void => setCopied(true),
      (e: unknown): void => console.error('Could not copy the agent page link', e),
    );
  };
  return (
    <section aria-labelledby="agent-elsewhere-title" className="space-y-3" data-testid="agent-for-a-computer">
      <div className="flex items-start gap-3">
        <Laptop className="mt-0.5 h-5 w-5 shrink-0 text-primary-accent" aria-hidden="true" />
        <div>
          <h2 id="agent-elsewhere-title" className="text-lg font-semibold">{copy.heading}</h2>
          <p className="text-sm text-muted-foreground">{copy.body}</p>
        </div>
      </div>
      <p className="break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-sm" data-testid="agent-page-link">{link}</p>
      <button
        type="button"
        onClick={copyLink}
        className="inline-flex min-h-[44px] items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {copied ? copy.copied : copy.copyLink}
      </button>
    </section>
  );
}

/** While the first answer is awaited: a named, busy placeholder rather than a blank page or a false "not installed". */
export function LookingForAgent(): JSX.Element {
  return (
    <div role="status" aria-busy="true" className="space-y-3" data-testid="agent-looking">
      <p className="text-sm text-muted-foreground">Looking for the Citadel Agent on this computer…</p>
      <div className="h-24 rounded-lg bg-surface motion-safe:animate-pulse" aria-hidden="true" />
    </div>
  );
}
