/**
 * The two loaders (src/components/loading) in the places people meet them, chosen by `?scene=`, the
 * theme by `?mode=` and the motion tier by `?motion=`. check-loaders.mjs drives it. Not part of the app.
 */
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { RefreshCw } from 'lucide-react';
import '@/index.css';
import '@/styles/brand-tokens.css';
import { paintHarnessLook } from '../harness-look';
import { Button } from '@/components/ui/button';
import { WorkspaceLoaderSpinner } from '@/components/ui/workspace-loader-ui';
import { RouteFallback } from '@/components/RouteFallback';
import { ConnectLoadingModal } from '@/components/LoadingModalConfigs';
import { AppSkeleton } from '@/components/office/app-zone/app-loading';
import { AppLoadingPane } from '@/components/app-loading/AppLoadingPane';
import { ErrorScreen, LoadingScreen } from '@/components/file-manager/FileManagerStatusScreens';
import { Trace } from '@/components/loading/Trace';
import { SignInSilhouette } from '@/components/first-screen/SignInSilhouette';
import { CARD_WIDTH, ScreenCard } from '@/components/first-screen/ScreenCard';
import AllowAccessBlock from '@/components/connection/AllowAccessBlock';
import { LookPlace } from '@/components/office/app-zone/app-conversation/look/LookPlace';
import { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import type { ConversationFace } from '@/lib/citadel-apps/sdk/generated/ConversationFace';
import type { ConversationLook } from '@/lib/citadel-apps/sdk/generated/ConversationLook';
import { MemoryRouter } from 'react-router-dom';

const nothing = (): void => undefined;
const MB: number = 1024 * 1024;

function Small(): JSX.Element {
  return (
    <div className="flex flex-col items-start gap-[16px] p-[24px] text-[14px]">
      <Button><Trace className="h-4 w-4" label={null} />Joining…</Button>
      <Button variant="outline"><Trace className="h-4 w-4" label={null} />Saving…</Button>
      <Button variant="destructive"><Trace className="h-4 w-4" label={null} />Deleting…</Button>
      <Button size="icon" variant="ghost" aria-label="Refresh"><Trace className="h-4 w-4" label={null} /></Button>
      <p className="flex items-center gap-2 text-muted-foreground"><Trace className="h-4 w-4" label={null} />Loading permissions…</p>
      <p className="flex items-center gap-2"><Trace className="h-[11px] w-[11px] text-warning-emphasis" label={null} />Reconnecting…</p>
      <div className="flex w-full justify-center"><Trace className="h-8 w-8" label="Searching" /></div>
      <p className="flex items-center gap-2"><RefreshCw className="h-4 w-4" aria-hidden="true" />An icon beside them, for size</p>
    </div>
  );
}

function OnTheCard({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex items-center justify-center bg-background p-[16px]" style={{ minHeight: '100vh' }}>
      <ScreenCard label={label} width={CARD_WIDTH} testId="card" state={undefined} height={null} innerRef={undefined}>{children}</ScreenCard>
    </div>
  );
}

const APPROVAL_FACE: ConversationFace = { card: {
  heading: 'Approve this computer', lines: ['Open the link on a device where you are signed in, and compare the words.'],
  copy: { label: 'Copy link', text: 'https://example.com/approve' }, words: ['amber', 'lantern', 'river'], field: null, error: null, busy: false,
  actions: [{ id: 'cancel', label: 'Cancel' }],
  guide: { status: { kind: 'waiting', text: 'Waiting for your approval…' }, steps: [] },
} };
const APPROVAL_LOOK: ConversationLook = { skin: 'landscape', title: '', subtitle: '', sections: [], section: null, layout: 'tiles', loading: false, add: null };
const approval: ConversationStore = new ConversationStore();
void approval.port.ConversationShow({ face: APPROVAL_FACE, look: APPROVAL_LOOK });

/** A loader, then the page, then the next loader: how one leaves and the next goes on. */
function HandOver(): JSX.Element {
  const [at, setAt] = useState<'loading' | 'page' | 'next'>('loading');
  Object.assign(window, { loaderHarnessShow: setAt });
  if (at === 'page') return <p data-testid="page">The page</p>;
  return at === 'loading' ? <RouteFallback /> : <WorkspaceLoaderSpinner loadingMessage="Opening your workspace…" progress={0.6} showConnectButton={false} />;
}

const SCENES: Readonly<Record<string, () => JSX.Element>> = {
  workspace: () => <WorkspaceLoaderSpinner loadingMessage="Opening your workspace…" progress={0.6} showConnectButton={false} />,
  'workspace-first': () => <WorkspaceLoaderSpinner loadingMessage="Reaching your agent…" progress={0.2} showConnectButton />,
  route: RouteFallback,
  connecting: () => <ConnectLoadingModal open status="authenticating" username="ines" />,
  connected: () => <ConnectLoadingModal open status="ready" username="ines" />,
  'connect-failed': () => <ConnectLoadingModal open status="error" username="ines" onCancel={nothing} />,
  app: () => <div className="relative" style={{ height: 480 }}><AppSkeleton label="Starting Kanban…" onRetry={nothing} /></div>,
  'app-low': () => <div className="relative" style={{ height: 180 }}><AppSkeleton label="Starting Kanban…" onRetry={nothing} /></div>,
  files: () => <div className="flex" style={{ height: 480 }}><LoadingScreen label="Loading file system..." /></div>,
  'files-failed': () => <div className="flex" style={{ height: 480 }}><ErrorScreen error="Request timed out" onRetry={nothing} /></div>,
  docs: () => <div className="flex" style={{ height: 700 }}><AppLoadingPane appName="Citadel Docs" stage={{ kind: 'engine', bytes: { loaded: 3 * MB, total: 4 * MB } }} /></div>,
  'first-screen': () => <OnTheCard label="Sign in"><SignInSilhouette wait="connecting" computer /></OnTheCard>,
  'allow-access': () => <OnTheCard label="Sign in"><AllowAccessBlock view="waiting" /></OnTheCard>,
  approval: () => <div className="flex flex-col" style={{ height: '100vh' }}><LookPlace face={APPROVAL_FACE} look={APPROVAL_LOOK} shown={approval.snapshot()} store={approval} appName="synchronized.work" /></div>,
  small: Small,
  'hand-over': HandOver,
};

const params: URLSearchParams = new URLSearchParams(location.search);
const scene: string = params.get('scene') ?? '';
const Scene: (() => JSX.Element) | undefined = SCENES[scene];
if (Scene === undefined) throw new Error(`No such scene: ${scene}`);
document.documentElement.classList.toggle('dark', params.get('mode') === 'dark');
const motion: string | null = params.get('motion');
if (motion !== null) document.documentElement.classList.add(motion);
paintHarnessLook();
createRoot(document.getElementById('root') as HTMLElement).render(<MemoryRouter><Scene /></MemoryRouter>);
document.documentElement.dataset.harnessScene = scene;
