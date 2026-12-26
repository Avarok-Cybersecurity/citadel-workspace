/**
 * The card under a message for a link into the workspace: what it opens, its kind and where it is,
 * asked by this reader with their own session (lib/share/workspace-link-card.ts). A reader who may
 * not open it gets no card and no sign of one; the link stays the plain link in the text.
 */
import { useEffect, useState } from 'react';
import { BookUser, FileText, Folder, LayoutPanelLeft, MessageCircle, Users } from 'lucide-react';
import { DocumentLink } from '@/components/shared/DocumentLink';
import { debugLog } from '@/lib/debug-config';
import { cardForLink, workspaceLinkOf, type CardIO, type WorkspaceCard, type WorkspaceLink } from '@/lib/share/workspace-link-card';
import type { ShareKind } from '@/lib/share/target-rules';

const ICON: Readonly<Record<ShareKind, typeof Folder>> = {
  file: FileText, folder: Folder, node: LayoutPanelLeft, 'peer-chat': MessageCircle, 'group-chat': Users, directory: BookUser,
};

/** A card asked once a minute at most per link and session: a revoked link loses its card soon. */
const ASKED_FOR_MS: number = 60_000;
const asked: Map<string, { at: number; card: Promise<WorkspaceCard | null> }> = new Map();

/** This tab's I/O, loaded with the first workspace link a chat shows. */
async function hereIO(): Promise<{ io: CardIO; session: string }> {
  const [{ secureLinksApi }, { thisTabsServer }, { default: WorkspaceService }] = await Promise.all([
    import('@/lib/share/secure-links-api'), import('@/lib/share/resolve-here'), import('@/lib/workspace-service'),
  ]);
  return { io: { ready: secureLinksApi.ready, sessionServer: thisTabsServer, preview: secureLinksApi.preview }, session: String(WorkspaceService.currentCid) };
}

async function cardOnce(link: WorkspaceLink, href: string): Promise<WorkspaceCard | null> {
  const { io, session } = await hereIO();
  const key: string = `${session}|${href}`;
  const kept: { at: number; card: Promise<WorkspaceCard | null> } | undefined = asked.get(key);
  if (kept !== undefined && Date.now() - kept.at < ASKED_FOR_MS) return kept.card;
  const card: Promise<WorkspaceCard | null> = cardForLink(io, link);
  asked.set(key, { at: Date.now(), card });
  return card;
}

export function useWorkspaceLinkCard(href: string): WorkspaceCard | null {
  const [card, setCard] = useState<WorkspaceCard | null>(null);
  useEffect(() => {
    let live: boolean = true;
    setCard(null);
    const link: WorkspaceLink | null = workspaceLinkOf(href, window.location.origin);
    if (link === null) return undefined;
    cardOnce(link, href)
      .then((found: WorkspaceCard | null): void => { if (live) setCard(found); })
      .catch((error: unknown): void => debugLog('WorkspaceLinkCard', 'No card for this link', error));
    return (): void => { live = false; };
  }, [href]);
  return card;
}

export function WorkspaceLinkCardView({ card, href }: { card: WorkspaceCard; href: string }): JSX.Element {
  const Icon: typeof Folder = ICON[card.kind];
  return (
    <div className="mt-[8px] w-[320px] max-w-full" data-testid="workspace-link-card" data-kind={card.kind}>
      <DocumentLink href={href} look="card">
        <span className="flex items-start gap-[10px] overflow-hidden rounded-md border border-border bg-background px-[10px] py-[8px] text-left text-foreground">
          <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
            <Icon className="h-[20px] w-[20px]" aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
            <span className="truncate text-sm font-medium" data-testid="workspace-link-card-title">{card.title}</span>
            <span className="truncate text-xs text-muted-foreground" data-testid="workspace-link-card-place">
              {card.place === null ? card.label : `${card.label} · ${card.place}`}
            </span>
          </span>
        </span>
      </DocumentLink>
    </div>
  );
}

/** Nothing until (and unless) this reader's own card arrives. */
export function WorkspaceLinkCard({ href }: { href: string }): JSX.Element | null {
  const card: WorkspaceCard | null = useWorkspaceLinkCard(href);
  return card === null ? null : <WorkspaceLinkCardView card={card} href={href} />;
}
