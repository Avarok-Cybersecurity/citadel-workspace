/**
 * The Citadel Docs ribbon: Home, Insert and Layout, Word's commands in this app's design.
 * Every control sends one EditorCommand through the editor in EditorControllerContext and
 * hands focus back to the page. There is no ribbon until an editor is provided; with no
 * right to edit, or an IME composition open, every control says why it cannot run. Shortcuts are the editor's: the ribbon only names them.
 *
 * At desktop width the tabs and the chosen tab's toolbar share ONE row, the toolbar's overflow in
 * its More (RibbonOverflowToolbar), and the status line sits in the host's status bar
 * (`statusSlot`), under the page instead of over it. On a phone the ribbon is one row of the
 * most-used actions and More (PhoneRibbon), which discloses the tabs with their groups folded to
 * buttons; the status line sits under it.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { EditorState } from '@/lib/cdoc/editor/controller';
import type { ActionGate } from '@/hooks/use-permission-result';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { CdocFontFaces } from './CdocFontFaces';
import { HomeRibbon } from './HomeRibbon';
import { InsertRibbon } from './InsertRibbon';
import { StoryBar } from './HeaderFooter';
import { LayoutRibbon } from './LayoutRibbon';
import { PhoneRibbon } from './PhoneRibbon';
import { DocumentActionsContext, type OfferDocumentActions, type OpenDocumentActions } from './document-actions';
import { useEditorController, useEditorState, type RibbonEditor } from './editor-context';
import { RibbonContext, useRibbonValue, type Ribbon } from './ribbon-context';
import type { RibbonEnvironment } from './ribbon-environment';

/** Shown while the engine does not report the caret's formatting, which the toggles then cannot show. */
const UNKNOWN_CARET: string = 'Formatting at the cursor shows once you click or type in the document.';

export type RibbonTab = 'home' | 'insert' | 'layout';

const TABS: readonly { readonly id: RibbonTab; readonly label: string }[] = [
  { id: 'home', label: 'Home' }, { id: 'insert', label: 'Insert' }, { id: 'layout', label: 'Layout' },
];

export interface DocsRibbonProps {
  /** Whether the person may change the document. */
  readonly edit: ActionGate;
  /** The name a new comment is signed with; null until it has loaded. */
  readonly commentAuthor: string | null;
  readonly environment: RibbonEnvironment;
  /** Why a picture cannot be inserted in this document, or null where it can. */
  readonly pictures: string | null;
  /** Where the status line sits at desktop width (the host's status bar); null puts it under the toolbar. */
  readonly statusSlot: HTMLElement | null;
  /** What else drives the editor through this ribbon's runner (the page view's context menu). */
  readonly children?: ReactNode;
}

export function DocsRibbon({ edit, commentAuthor, environment, pictures, statusSlot, children }: DocsRibbonProps): JSX.Element | null {
  const editor: RibbonEditor | null = useEditorController();
  const state: EditorState | null = useEditorState(editor);
  const compact: boolean = useIsMobile();
  const ribbon: Ribbon = useRibbonValue(editor, state, edit, environment, compact);
  const [tab, setTab] = useState<RibbonTab>('home');
  // What opens the page view's context menu at the caret, once the page view offers it.
  const [documentActions, setDocumentActions] = useState<OpenDocumentActions | null>(null);
  const offerDocumentActions: OfferDocumentActions = useCallback((open: OpenDocumentActions | null): void => setDocumentActions((): OpenDocumentActions | null => open), []);
  // No ribbon until the editor has opened: controls with nothing to drive would only say so.
  if (editor === null) return null;
  // Where it never moves the toolbar: under it (a phone, or no status bar to sit in), where it
  // wraps to its whole text, or in the host's status bar. Mounted empty, so what it says later is
  // announced; empty, it takes no room.
  const status: JSX.Element = (
    <p role="status" data-testid="docs-ribbon-status"
      className={cn('min-w-0 text-[12px] leading-tight text-muted-foreground empty:sr-only', statusSlot === null || compact ? 'pt-1' : 'pb-1')}>
      {ribbon.failure ?? ribbon.notice ?? ribbon.disabledReason ?? (ribbon.caret.known ? '' : UNKNOWN_CARET)}
    </p>
  );
  const tabs: JSX.Element = (
    <TabsList aria-label="Ribbon" className="h-auto shrink-0 gap-1 bg-transparent p-0">
      {TABS.map((t: { id: RibbonTab; label: string }): JSX.Element => (
        <TabsTrigger key={t.id} value={t.id} data-testid={`docs-ribbon-tab-${t.id}`}
          className="h-[44px] rounded-b-none border-b-2 border-transparent px-3 data-[state=active]:border-primary data-[state=active]:shadow-none">
          {t.label}
        </TabsTrigger>
      ))}
    </TabsList>
  );
  const contents: JSX.Element = (
    <>
      <TabsContent value="home" tabIndex={-1} className={cn('mt-0', !compact && 'min-w-0 flex-1')}><HomeRibbon /></TabsContent>
      <TabsContent value="insert" tabIndex={-1} className={cn('mt-0', !compact && 'min-w-0 flex-1')}><InsertRibbon commentAuthor={commentAuthor} pictures={pictures} /></TabsContent>
      <TabsContent value="layout" tabIndex={-1} className={cn('mt-0', !compact && 'min-w-0 flex-1')}><LayoutRibbon /></TabsContent>
    </>
  );
  return (
    <RibbonContext.Provider value={ribbon}>
      <TooltipProvider delayDuration={400}>
        <CdocFontFaces />
        <Tabs value={tab} onValueChange={(next: string): void => setTab(next as RibbonTab)} data-testid="docs-ribbon"
          className="border-b border-border bg-card px-2 py-1 sm:px-4">
          {compact ? <PhoneRibbon tabs={tabs} contents={contents} documentActions={documentActions} /> : <div className="flex min-w-0 items-center gap-2">{tabs}{contents}</div>}
          <StoryBar />
          {compact || statusSlot === null ? status : createPortal(status, statusSlot)}
        </Tabs>
      </TooltipProvider>
      <DocumentActionsContext.Provider value={offerDocumentActions}>{children}</DocumentActionsContext.Provider>
    </RibbonContext.Provider>
  );
}
