/**
 * The sign-in page's non-dialog screens: looking for the agent, no agent, a refused link, a stopped
 * sign-in, cancelled, and on the way back to the app.
 */
import { Trace } from '@/components/loading/Trace';
import { AlertTriangle, Download } from 'lucide-react';
import { AgentSetup } from '@/components/agent-setup/AgentSetup';
import { OtherComputer } from '@/components/sign-in-with-citadel/OtherComputer';
import { Button } from '@/components/ui/button';
import { explain, type Explanation } from '@/lib/sign-in-with-citadel/messages';

export function Busy({ label, testId }: { label: string; testId: string }): JSX.Element {
  return (
    <div role="status" aria-busy="true" className="flex items-center gap-3 text-sm text-muted-foreground" data-testid={testId}>
      <Trace className="h-5 w-5" label={null} />
      <span>{label}</span>
    </div>
  );
}

/** No agent answered: where to open the link instead, Retry, and the one install component. Nothing has been sent to the issuer. */
export function NoAgentScreen({ href, onRetry }: { href: string; onRetry: () => void }): JSX.Element {
  return (
    <section aria-labelledby="sign-in-no-agent-title" className="space-y-4" data-testid="sign-in-no-agent">
      <OtherComputer href={href} found="No Citadel Agent answered on this computer." />
      <div className="flex items-start gap-3">
        <Download className="mt-0.5 h-5 w-5 shrink-0 text-primary-accent" aria-hidden="true" />
        <div>
          <h2 id="sign-in-no-agent-title" className="text-lg font-semibold">Is this that computer, or your first time here?</h2>
          <p className="text-sm text-muted-foreground">Start the Citadel Agent, or install it below, then press Retry.</p>
        </div>
      </div>
      <Button type="button" onClick={onRetry} data-testid="sign-in-retry">Retry</Button>
      <AgentSetup layout="full" navigatorRef={navigator} />
    </section>
  );
}

export function Stopped({ code, testId, action }: { code: string; testId: string; action?: { label: string; run: () => void } }): JSX.Element {
  const said: Explanation = explain(code);
  return (
    <section role="alert" aria-labelledby={`${testId}-title`} className="space-y-3" data-testid={testId} data-code={code}>
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive-emphasis" aria-hidden="true" />
        <div>
          <h2 id={`${testId}-title`} className="text-lg font-semibold">{said.title}</h2>
          <p className="text-sm text-muted-foreground">{said.body}</p>
        </div>
      </div>
      {action && <Button type="button" onClick={action.run} data-testid={`${testId}-action`}>{action.label}</Button>}
    </section>
  );
}

export function Cancelled(): JSX.Element {
  return (
    <section aria-labelledby="sign-in-cancelled-title" className="space-y-2" data-testid="sign-in-cancelled">
      <h2 id="sign-in-cancelled-title" className="text-lg font-semibold">Sign-in cancelled</h2>
      <p className="text-sm text-muted-foreground">Nothing was shared with the app. You can close this tab.</p>
    </section>
  );
}
