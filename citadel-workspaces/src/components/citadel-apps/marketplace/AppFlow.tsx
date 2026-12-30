/**
 * One app, from its listing to installed: detail, scope, consent, the server's work, the answer.
 * The steps are install-flow.ts's; this draws each and sends the install. Reached from a node's
 * "+" (`forTab`), the scope starts at "this page and the pages below it" when this person may
 * choose it, and the installed app is then added as the node's tab.
 */
import { useReducer, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { AppInstall, AppSurface, Capability, InstallScope } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import { flowReducer, START, type FlowState } from '@/lib/citadel-apps/install-flow';
import { installScopeOf, scopeDomain, scopeOptions, type ScopeChoice, type ScopeContext, type ScopeOption } from '@/lib/citadel-apps/scope-options';
import { consentRows, grantOf, grantProblem, keyTrust, type ConsentRow } from '@/lib/citadel-apps/consent-model';
import { scopeKindOf } from '@/lib/citadel-apps/chat-scope';
import { eachSees, factsOf } from '@/lib/citadel-apps/who-sees';
import { scopeSentence } from '@/lib/citadel-apps/scope-sentence';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import { adminAskAbout, managersLine } from '@/lib/citadel-apps/refused-install';
import { appsSurface } from '@/lib/recovery-route/surfaces/apps';
import { installApp, type AppsResult } from '@/lib/workspace-service/apps-operations';
import { listingOffer } from '@/lib/citadel-apps/listing-offer';
import { appLinkUrl } from '@/lib/citadel-apps/app-link';
import { AppsRefusalNotice } from './AppsRefusalNotice';
import { ListingDetail } from './ListingDetail';
import { AppReviews } from './AppReviews';
import { AskToInstall } from './AskToInstall';
import { ScopePicker } from './ScopePicker';
import { ConsentPanel } from './ConsentPanel';
import { SurfaceChoice } from './SurfaceChoice';
import { drawnHere, surfacesToSend, switchesAt } from '@/lib/citadel-apps/surfaces';
import type { MarketplaceDeps, MarketplaceViewer } from './marketplace-types';

interface AppFlowProps {
  app: ListedApp;
  installs: readonly AppInstall[];
  deps: MarketplaceDeps;
  viewer: MarketplaceViewer;
  onInstalled: (install: AppInstall) => void;
  onDone: () => void;
  /** Show the marketplace's installed apps (a refusal that it is installed already). */
  onShowInstalled: () => void;
  /** Adding a tab to `viewer.nodeId`: the install is then appended to its tabs; null otherwise. */
  forTab: { add: (appId: string) => Promise<boolean> } | null;
}

/** The scope a tab's install starts at: the page and below, when this person may choose it. */
export function preferredTabScope(options: readonly ScopeOption[]): ScopeChoice | null {
  return options.some((o: ScopeOption): boolean => o.choice === 'node_tree' && o.enabled) ? 'node_tree' : null;
}

/** The page a node scope names, for the app link an admin is sent; null for any other scope. */
const scopeNode = (scope: InstallScope): string | null =>
  typeof scope === 'object' && 'Node' in scope ? scope.Node : typeof scope === 'object' && 'NodeTree' in scope ? scope.NodeTree : null;

export function AppFlow({ app, installs, deps, viewer, onInstalled, onDone, onShowInstalled, forTab }: AppFlowProps): JSX.Element {
  const [state, dispatch] = useReducer(flowReducer, START);
  const [tabAdded, setTabAdded] = useState<boolean | null>(null);
  const [asking, setAsking] = useState<boolean>(false);
  const manages: boolean = viewer.authority.holds('AppManage', viewer.rootId) === 'yes';
  const ask: (() => void) | null = manages ? null : (): void => setAsking(true);
  const m: ListedApp['manifest'] = app.manifest;
  const mine: AppInstall[] = installs.filter((i: AppInstall) => i.app_id === m.id);
  const sentence = (scope: InstallScope): string => scopeSentence(scope, viewer.reach(scope), viewer.nodeName);

  /** Sends the install and dispatches its answer, which the step it moves to then shows. */
  const install = async (scope: InstallScope, granted: Capability[], surfaces: AppSurface[] | null): Promise<AppsResult<AppInstall>> => {
    const result: AppsResult<AppInstall> = await installApp(deps.transport, {
      appId: m.id, version: m.version, listing: listingOffer(app.listing), scope, granted, pinnedPublisherKey: m.publisher.mldsa65_public_key, injectRequirement: false, surfaces,
    });
    if (result.ok) {
      onInstalled(result.value);
      if (forTab !== null) setTabAdded(await forTab.add(m.id));
      dispatch({ kind: 'installed', install: result.value });
    } else {
      dispatch({ kind: 'refused', refusal: result.refusal });
    }
    return result;
  };

  const s: FlowState = state;
  const ctx: ScopeContext = { scopes: m.scopes, audience: m.audience, nodeId: viewer.nodeId, chat: viewer.chat, rootId: viewer.rootId, authority: viewer.authority };
  const chooseScope = (): void => {
    dispatch({ kind: 'choose-scope' });
    const chatChoice: ScopeOption | undefined = viewer.chat === null ? undefined : scopeOptions(ctx).find((o: ScopeOption) => o.choice === viewer.chat?.kind && o.enabled);
    const preferred: ScopeChoice | null = chatChoice !== undefined ? chatChoice.choice : forTab === null ? null : preferredTabScope(scopeOptions(ctx));
    if (preferred !== null) dispatch({ kind: 'select', choice: preferred, people: [] });
  };
  if (asking && (s.step === 'detail' || s.step === 'consent')) return <AskToInstall app={app} transport={deps.transport} viewer={viewer} wanted={s.step === 'consent' ? s.scope : null} onDone={(): void => setAsking(false)} />;
  if (s.step === 'detail') {
    const reviews: JSX.Element = <AppReviews transport={deps.transport} appId={m.id} me={viewer.me} managesApps={manages} />;
    return <ListingDetail app={app} installs={mine} onInstall={chooseScope} onAsk={ask} reviews={reviews} />;
  }

  if (s.step === 'scope') {
    const go = (): void => {
      if (s.choice === null) return;
      const scope: InstallScope | null = installScopeOf(s.choice, viewer.me, viewer.nodeId, s.people, viewer.chat);
      if (scope !== null) dispatch({ kind: 'consent', scope });
    };
    return (
      <ScopePicker
        options={scopeOptions(ctx)}
        nodeName={viewer.nodeId === null ? null : viewer.nodeName(viewer.nodeId)}
        chat={viewer.chat}
        members={viewer.members.filter((name: string) => name !== viewer.me)}
        selection={{ choice: s.choice, people: s.people }}
        onSelect={(next) => dispatch({ kind: 'select', choice: next.choice, people: next.people })}
        onContinue={go}
        onBack={() => dispatch({ kind: 'back' })}
      />
    );
  }

  if (s.step === 'consent') {
    const rows: ConsentRow[] = consentRows(m, new Set(s.turnedOff), viewer.authority, scopeDomain(s.scope, viewer.rootId));
    return (
      <ConsentPanel
        app={app}
        scopeSentence={sentence(s.scope)}
        whoSees={scopeKindOf(s.scope) === 'self' ? 'Only you will be able to open it.' : eachSees(factsOf(m, grantOf(rows)))}
        rows={rows}
        onToggle={(cap, on) => dispatch({ kind: 'toggle', cap, on })}
        surfaces={<SurfaceChoice switches={switchesAt(m.surfaces, s.scope)} here={drawnHere(m.surfaces, s.scope)} off={s.surfacesOff} onToggle={(surface, on) => dispatch({ kind: 'toggle-surface', surface, on })} />}
        trust={keyTrust(m.publisher.mldsa65_public_key, installs, m.id)}
        problem={grantProblem(rows)}
        onAsk={ask}
        onInstall={() => {
          const granted: Capability[] = grantOf(rows);
          const surfaces: AppSurface[] | null = surfacesToSend(m.surfaces, new Set(m.surfaces.filter((x: AppSurface) => !s.surfacesOff.includes(x))));
          dispatch({ kind: 'install', granted, surfaces });
          void install(s.scope, granted, surfaces);
        }}
        onBack={() => dispatch({ kind: 'back' })}
        clock={deps.clock}
      />
    );
  }

  if (s.step === 'installing') {
    return (
      <div role="status" className="flex flex-col gap-[8px] py-[32px]" data-testid="apps-install-progress">
        <p className="font-medium text-foreground">Installing {m.name}…</p>
        <p className="text-sm text-muted-foreground">The workspace server is fetching the app and checking its signature and hash.</p>
      </div>
    );
  }

  if (s.step === 'done') {
    return (
      <div role="status" className="flex flex-col gap-[12px] py-[12px]" data-testid="apps-install-done">
        <p className="font-medium text-foreground">{m.name} {s.install.version} is installed.</p>
        <p className="text-sm text-muted-foreground">For: {sentence(s.install.scope)}</p>
        {tabAdded !== null && (
          <p className="text-sm text-foreground" data-testid="apps-install-tab">
            {tabAdded ? 'It is now a tab on this page.' : 'It was not added as a tab; you can add it with “+”.'}
          </p>
        )}
        <Button className="min-h-[44px] self-start" onClick={onDone}>Done</Button>
      </div>
    );
  }

  const failed: FlowState & { step: 'failed' } = s;
  // Sent from the refusal, which stays up while it runs: an automatic retry waits for each answer.
  const retry = async (): Promise<void> => {
    if (!(await install(failed.scope, failed.granted, failed.surfaces)).ok) throw new Error('It was not installed this time either.');
  };
  const link: string = appLinkUrl(viewer.origin, { appId: m.id, nodeId: scopeNode(s.scope), version: m.version, server: viewer.serverAddress });
  const copy: string = refusalCopy(s.refusal);
  return (
    <AppsRefusalNotice
      testId="apps-install-failed"
      surface={appsSurface(s.refusal)}
      message={`${m.name} was not installed. ${copy}`}
      forManagers={managersLine(s.refusal, manages)}
      binding={{
        retry,
        focus: (): void => dispatch({ kind: 'back' }),
        askAbout: adminAskAbout({ appName: m.name, version: m.version, where: sentence(s.scope), link, copy }),
        dismiss: onShowInstalled,
      }}
    />
  );
}
