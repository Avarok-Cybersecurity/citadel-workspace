/**
 * A chat's document tab: the Citadel Docs canvas, kept live with the chat's peer or channel, its
 * title bar saying who it is shared with (and offering its rename, where one is carried); or, when
 * the document does not open as a canvas, the notice that says why. Beside a docked conversation
 * the chat's tabs (`tabs`) stand in the title bar, in the title's place: the chosen tab names it.
 */
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pencil, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AppLoadingPane } from '@/components/app-loading/AppLoadingPane';
import { DocumentHost, type DocumentPermissions } from '@/components/documents/DocumentHost';
import type { DocumentSource } from '@/lib/cdoc/document-source';
import { loadCdocRuntime } from '@/lib/cdoc/runtime-loader';
import { browserDocumentFiles } from '@/lib/document-files';
import type { LoadStage } from '@/lib/app-loading/load-stage';
import type { ValueStore } from '@/lib/value-store';
import { RenameDocumentDialog } from '../RenameDocumentDialog';
import type { ChatDocumentOpening } from './chat-document-opening';
import { UnopenedDocument } from './UnopenedDocument';

const OPENING: LoadStage = { kind: 'app' };
/** The replica is what opens (chat-replica.ts); the source is only what a replica-less view would show. */
const KEPT_REPLICA: DocumentSource = { kind: 'blank' };
const MAY_EDIT: DocumentPermissions = { edit: { enabled: true, reason: null } };

interface ChatDocumentPaneProps {
  readonly docId: string;
  /** The title the chat message gave it, until the document's own is known. */
  readonly title: string;
  readonly peerName: string;
  /** Who it is kept live with, as the strip above it says it (the transport's `sharedWith`). */
  readonly sharedWith: string;
  readonly selfName: string;
  /** Null while it is being opened. */
  readonly opening: ChatDocumentOpening | null;
  readonly onRetry: () => void;
  readonly onRename: (title: string) => Promise<void>;
  /** The chat's tabs, where they share the document's title bar; null where they keep their own row. */
  readonly tabs: ReactNode | null;
  /** What the chat's header says that moved into the title bar (a channel's roster), ahead of who it is shared with; null for nothing. */
  readonly note: ReactNode | null;
}

const subscribeNone = (): (() => void) => (): void => undefined;
const nothing = (): null => null;

function useStore<T>(store: ValueStore<T> | null): T | null {
  return useSyncExternalStore(store === null ? subscribeNone : store.subscribe, store === null ? nothing : store.get);
}

export function ChatDocumentPane({ docId, title, peerName, sharedWith, selfName, opening, onRetry, onRename, tabs, note }: ChatDocumentPaneProps): JSX.Element {
  const [renaming, setRenaming] = useState<boolean>(false);
  const canvas: Extract<ChatDocumentOpening, { kind: 'canvas' }> | null = opening?.kind === 'canvas' ? opening : null;
  const shownTitle: string = useStore(canvas?.document.title ?? null) ?? title;
  if (opening === null || opening.kind === 'unopened') {
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col bg-background">
        {tabs !== null && <div className="flex min-h-[44px] min-w-0 items-center border-b border-border px-2 sm:px-4">{tabs}</div>}
        {opening === null
          ? <AppLoadingPane appName="Citadel Docs" stage={OPENING} />
          : <UnopenedDocument title={title} peerName={peerName} reason={opening.reason} onRetry={onRetry} />}
      </div>
    );
  }
  const badges: JSX.Element = (
    <>
      <span className="ml-auto inline-flex min-h-[28px] min-w-[36px] max-w-[24rem] shrink-[100] items-center gap-[6px] rounded-full border border-border px-[10px] text-xs text-muted-foreground" title={sharedWith} data-testid="live-doc-shared-with">
        <Users className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
        {note !== null && <span className="shrink-0" data-testid="live-doc-note">{note}<span aria-hidden="true"> ·</span></span>}
        <span className="truncate">{sharedWith}</span>
      </span>
      {opening.document.rename !== null && <Button
        variant="ghost" size="icon" className="h-[44px] w-[44px] shrink-0 text-muted-foreground hover:text-foreground"
        onClick={(): void => setRenaming(true)} data-testid="live-doc-rename" aria-label={`Rename ${shownTitle}`} title="Rename"
      >
        <Pencil className="h-[16px] w-[16px]" aria-hidden="true" />
      </Button>}
    </>
  );
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-background" data-testid="chat-document-pane" data-document-id={docId}>
      <div className="flex min-h-0 flex-1 flex-col">
        <DocumentHost
          nodeId={docId} appId="docs" title={shownTitle} permissions={MAY_EDIT} documentSource={KEPT_REPLICA}
          loadCdocRuntime={loadCdocRuntime} commentAuthor={selfName} files={browserDocumentFiles} original={null}
          editing={opening.document.editing} lead={tabs} badges={badges}
        />
      </div>
      <RenameDocumentDialog open={renaming} currentTitle={shownTitle} onRename={onRename} onClose={(): void => setRenaming(false)} />
    </div>
  );
}
