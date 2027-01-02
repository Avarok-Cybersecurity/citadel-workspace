/**
 * What the file manager shows in place of a folder: the screen that says why there is none, or the
 * file its address names, opened in Citadel Docs. The page and a desktop's window both show it.
 */
import type { ReactNode } from 'react';
import { loadCdocRuntime } from '@/lib/cdoc/runtime-loader';
import { browserDocumentFiles } from '@/lib/document-files';
import { pageOpenGrants } from '@/lib/recent-files/page-recent-files';
import type { OpenReport } from '@/lib/recent-files/app-open-reports';
import { isLiveDocument } from '@/lib/revfs/file-states';
import { findNodeByPath } from '@/lib/revfs/tree-operations';
import { parentPath } from '@/lib/revfs/tree-queries';
import type { RevfsNode } from '@/types/revfs-types';
import { DocsFileScreen } from './DocsFileScreen';
import { ConnectingScreen, ErrorScreen, LoadingScreen, UnknownPeerScreen } from './FileManagerStatusScreens';
import { useFileManagerAddress } from './file-manager-address';
import { fileManagerScreen, type FileManagerScreen } from './file-manager-screen';
import { useOpenReport } from './use-open-report';
import type { UseFileManagerContentResult } from './useFileManagerContent';
import type { FileManagerView } from './useFileManagerView';

function OpenedFile({ fm, v, node }: { fm: UseFileManagerContentResult; v: FileManagerView; node: RevfsNode }): JSX.Element {
  const folder: string = parentPath(node.path);
  const folderName: string = folder === '/' ? fm.storageName : folder.slice(folder.lastIndexOf('/') + 1);
  const openId: string = useFileManagerAddress().key;
  const opened: OpenReport | null = useOpenReport(pageOpenGrants, 'docs', { account: fm.myCid, storage: fm.storage, path: node.path, name: node.name, peerName: fm.peerRegistered ? fm.storageLabel : null, openId });
  return (
    <DocsFileScreen
      node={node} folderName={folderName} onBack={() => fm.place.openFolder(folder)} onDownload={() => v.actions.download(node)}
      reader={fm.fileReader} loadCdocRuntime={loadCdocRuntime} files={browserDocumentFiles} opened={opened}
    />
  );
}

/** `children` is drawn while a folder is open; anything else has a screen of its own. */
export function FileManagerBody({ fm, v, shown, opened, children }: { fm: UseFileManagerContentResult; v: FileManagerView; shown: FileManagerScreen; opened: RevfsNode | null; children: ReactNode }): JSX.Element {
  if (shown === 'connecting') return <ConnectingScreen />;
  if (shown === 'finding-peers') return <LoadingScreen label="Finding your peers..." />;
  if (shown === 'unknown-peer') return <UnknownPeerScreen storage={fm.storage} onOpenServer={() => fm.place.openStorage({ kind: 'server' })} />;
  if (shown === 'loading') return <LoadingScreen label="Loading file system..." />;
  if (shown === 'error' || !fm.tree) return <ErrorScreen error={fm.error ?? null} onRetry={() => { void fm.refresh(); }} />;
  if (opened !== null) return <OpenedFile fm={fm} v={v} node={opened} />;
  return <>{children}</>;
}

export interface FileManagerShown {
  readonly shown: FileManagerScreen;
  /** A storage's tree is on screen. */
  readonly browsing: boolean;
  /** The address names a folder to list ... */
  readonly folder: RevfsNode | null;
  /** ... or a file opened in its app. */
  readonly opened: RevfsNode | null;
}

/** What the address names, once there is a storage to look in. */
export function shownBy(fm: UseFileManagerContentResult): FileManagerShown {
  const shown: FileManagerScreen = fileManagerScreen({
    myCid: fm.myCid, storage: fm.storage, peersLoading: fm.peersLoading, peerRegistered: fm.peerRegistered,
    treeLoading: fm.loading, hasError: Boolean(fm.error), hasTree: Boolean(fm.tree),
  });
  const browsing: boolean = shown === 'browser' && fm.tree !== null;
  const at: RevfsNode | null = browsing && fm.tree ? findNodeByPath(fm.tree, fm.currentPath) : null;
  // A live document's entry opens in its chat (use-open-live-document.ts), never as a file here.
  return { shown, browsing, folder: at?.type === 'directory' ? at : null, opened: at?.type === 'file' && !isLiveDocument(at) ? at : null };
}
