/**
 * About: which Citadel this is, and the computer it runs on, live while it is on screen. The
 * figures come from the agent on this computer and go nowhere else. The rules and the words are
 * lib/about; what this does to the world comes through its ports (about-ports.ts).
 */
import { useId, useMemo, useRef, useSyncExternalStore, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import ROUTE_PATHS from '@/app-route-paths.json';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { APP_BUILD, APP_VERSION } from '@/lib/about/app-version';
import { agentWords, detailsText, machineFacts, MISSING_WORDS, type BrowserFigures, type Fact, type MachineView, type Versions } from '@/lib/about/figures';
import { releasePageFor } from '@/lib/agent-download';
import { updaterSettings, type UpdaterSettings } from '@/lib/agent-update/update-state';
import type { AboutPorts } from './about-ports';
import { CopyDetails } from './CopyDetails';
import { LiveFigures } from './LiveFigures';
import { useMachine } from './use-machine';

const LINK: string = 'inline-flex min-h-[24px] items-center text-link underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-[44px]';

function Facts({ facts }: { facts: readonly Fact[] }): JSX.Element {
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-[16px] gap-y-[6px] text-[14px]">
      {facts.map((fact: Fact): JSX.Element => (
        <div key={fact.name} className="contents">
          <dt className="text-muted-foreground">{fact.name}</dt>
          <dd className="min-w-0 break-words text-right tabular-nums">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The one plain line about figures that are not here, and the way to them where there is one. */
function WhyMissing({ view }: { view: MachineView & { kind: 'missing' } }): JSX.Element {
  return (
    <div className="space-y-[4px] text-[14px]" data-testid="about-missing">
      <p role="status">{MISSING_WORDS[view.why]}</p>
      {view.why === 'in-page' && <Link className={LINK} to={ROUTE_PATHS.agent}>Get the Citadel Agent</Link>}
      {view.why === 'older' && <Link className={LINK} to={`${ROUTE_PATHS.agent}#updates`}>See its updates</Link>}
    </div>
  );
}

export function AboutPanel({ ports }: { ports: AboutPorts }): JSX.Element {
  const root: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const headingId: string = useId();
  const view: MachineView = useMachine(ports, root);
  const browser: BrowserFigures = useMemo((): BrowserFigures => ports.browser(), [ports]);
  const updater: UpdaterSettings | null = useSyncExternalStore(updaterSettings.subscribe, updaterSettings.get);
  const versions: Versions = { app: APP_VERSION, build: APP_BUILD, agent: updater === null || updater.current === '' ? null : updater.current };
  const facts: readonly Fact[] = machineFacts(view, browser);
  return (
    <div ref={root} className="space-y-[18px]" data-testid="about">
      <div className="flex items-start gap-[12px]">
        <CitadelLogo variant="mark" height={40} className="shrink-0" />
        <div className="min-w-0">
          <p className="text-[16px] font-semibold">Citadel Workspaces</p>
          <p className="text-[14px]" data-testid="about-version">Version {APP_VERSION} <span className="text-muted-foreground">(build {APP_BUILD})</span></p>
          <a className={`${LINK} text-[14px]`} href={releasePageFor(APP_VERSION)} target="_blank" rel="noopener noreferrer">What is new in {APP_VERSION}<span className="sr-only"> (opens in a new tab)</span></a>
        </div>
      </div>
      <Facts facts={[{ name: 'Citadel Agent', value: agentWords(versions, view) }]} />
      <section aria-labelledby={headingId} className="space-y-[12px] border-t border-border pt-[14px]">
        <h2 id={headingId} className="text-[15px] font-semibold">{view.kind === 'missing' && view.why === 'in-page' ? 'This device' : 'This computer'}</h2>
        {view.kind === 'asking' && <p role="status" className="text-[14px] text-muted-foreground">Asking the Citadel Agent…</p>}
        {view.kind === 'missing' && <WhyMissing view={view} />}
        {view.kind === 'live' && view.answer.machine !== null && <LiveFigures machine={view.answer.machine} history={view.history} />}
        {facts.length > 0 && <Facts facts={facts} />}
        {view.kind === 'live' && <p className="text-[12px] text-muted-foreground">Only you see these figures. They stay on this computer.</p>}
      </section>
      <CopyDetails read={(): string => detailsText(versions, view, browser)} />
    </div>
  );
}
