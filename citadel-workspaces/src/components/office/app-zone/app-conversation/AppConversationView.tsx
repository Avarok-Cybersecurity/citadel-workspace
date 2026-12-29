/**
 * The conversation itself: whose notes, the notes, the message box, and the app's lists beside
 * them. Side by side where there is room; below that the lists are a second tab.
 */
import { useMemo, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationShown, ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';
import { AppAsides } from './AppAsides';
import { AppComposer } from './AppComposer';
import { AppTranscript } from './AppTranscript';
import { PartyFilter } from './PartyFilter';
import type { Chosen } from './recipients';
import { saidLine } from './said-line';
import type { PlaceWidth } from './use-place-width';

interface AppConversationViewProps { view: ConversationView; shown: ConversationShown; store: ConversationStore; width: PlaceWidth; appName: string }

/** A note is one machine's when it wrote it or it was written to it; one for all is everyone's. */
const concerns = (id: string) => (row: ConversationRow): boolean => row.from === id || row.to.length === 0 || row.to.includes(id);

export function AppConversationView({ view, shown, store, width, appName }: AppConversationViewProps): JSX.Element {
  const [picked, setPicked] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen>('everyone');
  const party: string | null = view.parties.some((p) => p.id === picked) ? picked : null;
  const rows: readonly ConversationRow[] = useMemo(() => (party === null ? shown.rows : shown.rows.filter(concerns(party))), [shown.rows, party]);
  // Looking at one machine's notes, a person writes to that machine until they choose otherwise.
  const show = (id: string | null): void => {
    setPicked(id);
    setChosen(id !== null && view.parties.some((p) => p.id === id && p.writable) ? new Set([id]) : 'everyone');
  };
  const beside: boolean = width === 'wide';
  const lists: string = view.asides.map((a) => visibleLine(a.heading)).join(', ');
  const filter: JSX.Element = <PartyFilter parties={view.parties} everyone={view.everyone} shown={party} onShow={show} width={width} />;
  const talk: JSX.Element = (
    <>
      {!beside && <div className="shrink-0 px-[8px] pt-[8px]">{filter}</div>}
      <AppTranscript key={party ?? ''} rows={rows} empty={saidLine(view.empty)} appName={appName} />
      <AppComposer view={view} shown={shown} store={store} chosen={chosen} onChoose={setChosen} />
    </>
  );
  return (
    <div className="flex min-h-0 flex-1" data-testid="app-conversation" data-width={width}>
      {beside && <div className="w-[240px] shrink-0 overflow-y-auto border-r border-border p-[8px]">{filter}</div>}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Always mounted, so a notice that arrives is read out. */}
        <p role="status" className="shrink-0 border-b border-border bg-surface px-[16px] py-[8px] text-sm leading-[20px] text-foreground empty:hidden" data-testid="app-conversation-notice">{view.notice !== null && saidLine(view.notice)}</p>
        {beside || view.asides.length === 0 ? talk : (
          <Tabs defaultValue="conversation" className="flex min-h-0 flex-1 flex-col">
            {/* Lines of whole pixels: what is above the notes must not put their words between two. */}
            <TabsList className="h-auto w-full shrink-0 justify-start gap-[4px] rounded-none border-b border-border bg-transparent px-[8px] py-[4px]">
              <TabsTrigger value="conversation" className="min-h-[44px] leading-[20px]">Conversation</TabsTrigger>
              <TabsTrigger value="lists" className="min-h-[44px] min-w-0 leading-[20px]"><span className="truncate">{lists}</span></TabsTrigger>
            </TabsList>
            {/* Kept while the other is shown: the place in the notes, and what is half written, stay. */}
            <TabsContent value="conversation" forceMount className="mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">{talk}</TabsContent>
            <TabsContent value="lists" className="mt-0 min-h-0 flex-1 overflow-y-auto p-[16px]"><AppAsides asides={view.asides} /></TabsContent>
          </Tabs>
        )}
      </div>
      {beside && view.asides.length > 0 && <div className="w-[280px] shrink-0 overflow-y-auto border-l border-border p-[16px]" tabIndex={0} role="region" aria-label={lists}><AppAsides asides={view.asides} /></div>}
    </div>
  );
}
