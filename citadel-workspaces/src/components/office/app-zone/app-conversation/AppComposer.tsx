/**
 * Writing in a conversation an app shows: whom it goes to, then the chat's own message box with
 * nothing in it but the text. The text goes only once the app has taken it (conversation-store.ts).
 */
import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { MessageInput } from '@/components/chat/pane/MessageInput';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ConversationShown, ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';
import { saidLine } from './said-line';
import { recipientsLabel, recipientsOf, toggled, type Chosen } from './recipients';

interface AppComposerProps {
  view: ConversationView;
  shown: ConversationShown;
  store: ConversationStore;
  chosen: Chosen;
  onChoose: (chosen: Chosen) => void;
}

const TEXT_ONLY: { markdown: boolean; documents: boolean; files: boolean } = { markdown: false, documents: false, files: false };
const nothing = (): void => undefined;
const bytesOf = (text: string): number => new TextEncoder().encode(text).byteLength;

function Recipients({ view, chosen, onChoose }: Pick<AppComposerProps, 'view' | 'chosen' | 'onChoose'>): JSX.Element {
  const label: string = recipientsLabel(chosen, view.parties, view.everyone);
  const stay = (e: Event): void => e.preventDefault();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger data-testid="app-conversation-to" className="inline-flex min-h-[44px] min-w-0 max-w-full items-center gap-[6px] rounded-md px-[8px] text-sm text-foreground max-md:pt-[8px] hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="shrink-0 text-muted-foreground">To:</span><bdi className="truncate font-medium">{label}</bdi><ChevronDown className="h-[16px] w-[16px] shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="max-h-[50vh] min-w-[220px] max-w-[calc(100vw-16px)] overflow-y-auto">
        <DropdownMenuCheckboxItem className="min-h-[44px]" checked={chosen === 'everyone'} onSelect={stay} onCheckedChange={(on: boolean): void => onChoose(on ? 'everyone' : new Set())}>{visibleLine(view.everyone)}</DropdownMenuCheckboxItem>
        {view.parties.map((p: ConversationParty): JSX.Element => (
          <DropdownMenuCheckboxItem key={p.id} className="min-h-[44px]" disabled={!p.writable} checked={p.writable && chosen !== 'everyone' && chosen.has(p.id)} onSelect={stay} onCheckedChange={(): void => onChoose(toggled(chosen, p.id, view.parties))}>
            <span className="flex min-w-0 flex-col"><bdi className="truncate">{visibleLine(p.name)}</bdi><span className="text-xs text-muted-foreground">{saidLine(p.state)}</span></span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Why Send is off, in words, or null. */
function offBecause({ view, shown, chosen }: AppComposerProps): string | null {
  const { composer } = view;
  if (typeof composer === 'string') return null;
  if ('off' in composer) return visibleLine(composer.off.why);
  if (recipientsOf(chosen, view.parties).length === 0) return 'Choose who to write to.';
  const over: number = bytesOf(shown.draft) - composer.on.max_bytes;
  return over > 0 ? `Too long to send. Take out about ${over.toLocaleString()} characters.` : null;
}

export function AppComposer(props: AppComposerProps): JSX.Element | null {
  const { view, shown, store, chosen, onChoose } = props;
  const whyId: string = useId();
  if (view.composer === 'absent') return null;
  const off: string | null = offBecause(props);
  const why: string | null = off ?? (shown.refused === null ? null : visibleLine(shown.refused));
  const send = (): void => { if (shown.draft.trim() !== '') store.send(recipientsOf(chosen, view.parties).map((p: ConversationParty): string => p.id)); };
  return (
    <div className="shrink-0 border-t border-border bg-background [&_[data-composer]]:border-t-0 [&_[data-composer-row]]:pt-[4px] max-md:[&_[data-composer-row]]:pt-0" data-surface="over" role="group" aria-label="Write a note" aria-describedby={why === null ? undefined : whyId}>
      {/* Its words stand as far above the message box as the chat's composer keeps the box from its edge. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-[8px] px-[8px]" data-testid="app-conversation-to-row">
        <Recipients view={view} chosen={chosen} onChoose={onChoose} />
        <p id={whyId} role="status" className={`min-w-0 text-xs ${off === null ? 'text-destructive-emphasis' : 'text-muted-foreground'}`} data-testid="app-conversation-why">{why}</p>
      </div>
      <MessageInput
        testId="app-conversation-input" features={TEXT_ONLY} recipient={recipientsLabel(chosen, view.parties, view.everyone)} inputMessage={shown.draft} messageType="text"
        showMarkdownPreview={false} paused={false} isSending={shown.sending !== null} sendOff={off !== null} awaitingAcceptFrom={null}
        onInputChange={(text: string): void => store.setDraft(text)} onInputFocus={nothing} onInputBlur={nothing} onSubmit={send} onFileClick={nothing}
        stagedFiles={[]} onUnstageFile={nothing} linkCard={null} onRemoveLinkCard={nothing} fileDestination={null} destinationEndToEnd={false}
        onFormat={nothing} onTogglePreview={nothing} onMessageTypeChange={nothing} recent={null}
      />
    </div>
  );
}
