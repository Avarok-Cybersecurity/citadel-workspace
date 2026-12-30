/**
 * The App Store, a page in the main area (design: Featured, Browse, Installed, Requests, with
 * "from this workspace" as a Browse filter). A request card in the Scratchpad opens Requests. A listing opens its install flow in place; a space's
 * "+" opens Browse on what can be a tab there; a chat opens Browse with the chat offered as where
 * the app goes; an app link opens its listing. `onLeave` goes back to where the store was opened.
 */
import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AppCategory } from 'citadel-workspace-client-ts';
import type { AppStoreRequest, TabTarget } from '@/lib/citadel-apps/app-store-request';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { StoreFilter } from '@/lib/citadel-apps/store/catalogue-view';
import { useMarketplaceData, type MarketplaceData } from '../marketplace/use-marketplace-data';
import { useLinkedApp, type LinkedApp } from '../marketplace/use-linked-app';
import type { TabBrowse } from '../marketplace/AppsBrowse';
import { AppFlow } from '../marketplace/AppFlow';
import { InstalledApps } from '../marketplace/InstalledApps';
import type { MarketplaceDeps, MarketplaceViewer, MarketTab } from '../marketplace/marketplace-types';
import { FeaturedView } from './FeaturedView';
import { BrowseView } from './BrowseView';
import { LinkRefusal } from './LinkRefusal';
import { RequestsView } from './RequestsView';
import { hasAsks, useInstallAsks, type AsksView } from '../marketplace/use-install-asks';

export interface AppStoreProps {
  request: AppStoreRequest;
  deps: MarketplaceDeps;
  viewer: MarketplaceViewer;
  onLeave: () => void;
}

const TRIGGER: string = '!min-h-[44px] px-[12px] text-sm data-[state=active]:bg-primary data-[state=active]:text-primary-foreground';
const NO_FILTER: StoreFilter = { query: '', category: null, workspaceOnly: false };

/** Where a request opens: what to add or where to install it is chosen in Browse. */
const firstTab = (request: AppStoreRequest): MarketTab =>
  request.kind === 'requests' ? 'requests' : request.kind === 'tab' || request.kind === 'chat' || request.kind === 'themes' ? 'browse' : 'featured';

export function AppStore({ request, deps, viewer, onLeave }: AppStoreProps): JSX.Element {
  const data: MarketplaceData = useMarketplaceData(deps);
  const asks: AsksView = useInstallAsks(deps.transport);
  const [tab, setTab] = useState<MarketTab>(firstTab(request));
  const [filter, setFilter] = useState<StoreFilter>(NO_FILTER);
  const [themes, setThemes] = useState<boolean>(request.kind === 'themes');
  const [opened, setOpened] = useState<ListedApp | null>(null);
  const [linkDismissed, setLinkDismissed] = useState<boolean>(false);
  // Asked to open on something else while open (a refusal's "See all apps"): start from the list.
  const [openedFor, setOpenedFor] = useState<AppStoreRequest>(request);
  if (openedFor !== request) {
    setOpenedFor(request);
    setOpened(null);
    setLinkDismissed(false);
    setTab(firstTab(request));
    setThemes(request.kind === 'themes');
  }
  const linkedId: string | null = request.kind === 'link' && !linkDismissed ? request.link.appId : null;
  const linked: LinkedApp = useLinkedApp(linkedId, data, deps);
  const manages: boolean = viewer.authority.holds('AppManage', viewer.rootId) === 'yes';
  // Whoever could answer a request is the server's to say, not only an apps manager; and an asker sees theirs.
  const requests: boolean = manages || hasAsks(asks.state) || request.kind === 'requests';
  const showing: ListedApp | null = opened ?? (linked.kind === 'found' ? linked.app : null);
  const back = (): void => { setOpened(null); setLinkDismissed(true); };
  const target: TabTarget | null = request.kind === 'tab' ? request.target : null;
  const linkNode: string | null = request.kind === 'link' ? request.link.nodeId : null;
  const flowViewer: MarketplaceViewer = target !== null ? { ...viewer, nodeId: target.nodeId } : linkNode !== null ? { ...viewer, nodeId: linkNode } : viewer;
  const [adding, setAdding] = useState<string | null>(null);
  const addTab = async (app: ListedApp): Promise<void> => {
    if (target === null) return;
    setAdding(app.manifest.id);
    // A refused add is shown by the space pane's own write (use-node-tabs.ts); the list stays open.
    const added: boolean = await target.add(app.manifest.id);
    setAdding(null);
    if (added) onLeave();
  };
  const tabBrowse: TabBrowse | null = target === null ? null : {
    reach: { me: viewer.me, nodeId: target.nodeId, ancestors: viewer.ancestors(target.nodeId), installs: data.installs, tabs: target.tabs },
    nodeName: viewer.nodeName(target.nodeId), adding, add: (app: ListedApp): void => { void addTab(app); }, installAndAdd: setOpened,
  };
  const byCategory = (category: AppCategory): void => { setFilter({ ...filter, category }); setThemes(false); setTab('browse'); };
  // A search is for apps: it leaves the themes.
  const search = (query: string): void => { setFilter({ ...filter, query }); if (query !== '') { setThemes(false); if (tab !== 'browse') setTab('browse'); } };

  let body: JSX.Element;
  if (showing !== null) {
    body = (
      <div className="flex flex-col gap-[12px]">
        <Button variant="ghost" className="min-h-[44px] self-start" onClick={back} data-testid="apps-back-to-list">← All apps</Button>
        <AppFlow
          key={showing.manifest.id} app={showing} installs={data.installs} deps={deps} viewer={flowViewer} onInstalled={data.recordInstall}
          onDone={target === null && viewer.chat === null ? back : onLeave} onShowInstalled={(): void => { back(); setTab('installed'); }}
          forTab={target === null ? null : { add: target.add }}
        />
      </div>
    );
  } else if (linked.kind === 'looking') {
    body = <p role="status" className="py-[12px] text-foreground" data-testid="apps-link-looking">Looking for the app…</p>;
  } else if ((linked.kind === 'unavailable' || linked.kind === 'unreachable') && request.kind === 'link') {
    body = <LinkRefusal link={request.link} linked={linked} viewer={viewer} manages={manages} back={back} />;
  } else {
    body = (
      <Tabs value={tab} onValueChange={(v: string) => setTab(v as MarketTab)} className="flex flex-col gap-[16px]">
        <TabsList className="flex h-auto w-full flex-wrap justify-start gap-[4px] sm:w-auto sm:self-start" aria-label="App Store">
          <TabsTrigger value="featured" className={TRIGGER} data-testid="apps-tab-featured">Featured</TabsTrigger>
          <TabsTrigger value="browse" className={TRIGGER} data-testid="apps-tab-browse">Browse</TabsTrigger>
          <TabsTrigger value="installed" className={TRIGGER} data-testid="apps-tab-installed">Installed</TabsTrigger>
          {requests && <TabsTrigger value="requests" className={TRIGGER} data-testid="apps-tab-requests">Requests</TabsTrigger>}
        </TabsList>
        <TabsContent value="featured"><FeaturedView data={data} onOpen={setOpened} onCategory={byCategory} onBrowse={(): void => setTab('browse')} onThemes={(): void => { setThemes(true); setTab('browse'); }} /></TabsContent>
        <TabsContent value="browse"><BrowseView data={data} filter={filter} onFilter={setFilter} onOpen={setOpened} tab={tabBrowse} themes={themes && target === null} onThemes={setThemes} /></TabsContent>
        <TabsContent value="installed">
          <InstalledApps loading={data.loading} problem={data.serverProblem} installs={data.installs} apps={data.apps} deps={deps} viewer={viewer} onChanged={data.recordInstall} onRemoved={data.forgetInstall} />
        </TabsContent>
        {requests && (
          <TabsContent value="requests">
            <RequestsView asks={asks} apps={data.apps} transport={deps.transport} viewer={viewer} onInstalled={data.recordInstall} />
          </TabsContent>
        )}
      </Tabs>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[960px] flex-col gap-[16px] p-[16px] sm:p-[24px]" data-testid="app-store" aria-labelledby="app-store-title">
      <header className="flex flex-col gap-[12px] sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-col gap-[2px]">
          <h1 id="app-store-title" className="text-xl font-semibold text-foreground">Apps</h1>
          <p className="text-sm text-muted-foreground">Apps can do only what you allow when you install them.</p>
        </div>
        {showing === null && (
          <Input
            type="search" value={filter.query} onChange={(e: React.ChangeEvent<HTMLInputElement>): void => search(e.target.value)}
            placeholder="Search apps" aria-label="Search apps" className="min-h-[44px] sm:max-w-[280px]" data-testid="apps-search"
          />
        )}
      </header>
      {body}
    </section>
  );
}
