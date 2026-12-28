/**
 * Whose notes are shown: everyone's, or one machine's. A list beside the conversation where there
 * is room, a row above it on a tablet, one menu on a phone. A state is always words.
 */
import { Fragment } from 'react';
import { ChevronDown } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import { saidLine } from './said-line';
import type { PlaceWidth } from './use-place-width';

interface PartyFilterProps {
  parties: readonly ConversationParty[];
  everyone: string;
  /** The party whose notes are shown, or null for all. */
  shown: string | null;
  onShow: (id: string | null) => void;
  width: PlaceWidth;
}

const FOCUS: string = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ENTRY: string = `flex min-h-[44px] min-w-0 flex-col items-start justify-center rounded-md px-[10px] py-[6px] text-left text-sm leading-[20px] hover:bg-foreground/10 ${FOCUS}`;

/** Everything `PartyWords` shows, as one name for a control. */
function partyLabel({ name, state, lines }: ConversationParty): string {
  return [visibleLine(name), saidLine(state), ...lines.map(visibleLine)].join(', ');
}

function PartyWords({ party, details }: { party: ConversationParty; details: boolean }): JSX.Element {
  return (
    <>
      <span className="flex w-full min-w-0 items-baseline gap-[8px]">
        <bdi className="min-w-0 truncate font-medium text-foreground">{visibleLine(party.name)}</bdi>
        <span className="shrink-0 text-xs text-muted-foreground">{saidLine(party.state)}</span>
      </span>
      {details && party.lines.map((line: string, i: number): JSX.Element => <span key={i} className="w-full truncate text-xs text-muted-foreground">{visibleLine(line)}</span>)}
    </>
  );
}

function PhoneMenu({ parties, everyone, shown, onShow }: PartyFilterProps): JSX.Element {
  const party: ConversationParty | undefined = parties.find((p) => p.id === shown);
  const label: string = party === undefined ? visibleLine(everyone) : `${visibleLine(party.name)}, ${saidLine(party.state)}`;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger aria-label={`Show notes of: ${label}`} data-testid="app-conversation-parties" className={`inline-flex min-h-[44px] min-w-0 max-w-full items-center gap-[6px] rounded-md border border-control-border px-[12px] text-sm ${FOCUS}`}>
        <bdi className="truncate">{label}</bdi><ChevronDown className="h-[16px] w-[16px] shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[60vh] max-w-[calc(100vw-16px)] overflow-y-auto">
        <DropdownMenuRadioGroup value={shown ?? ''} onValueChange={(id: string): void => onShow(id === '' ? null : id)}>
          <DropdownMenuRadioItem value="" className="min-h-[44px]">{visibleLine(everyone)}</DropdownMenuRadioItem>
          {parties.map((p: ConversationParty): JSX.Element => (
            <DropdownMenuRadioItem key={p.id} value={p.id} className="min-h-[44px]"><span className="flex min-w-0 flex-col"><PartyWords party={p} details /></span></DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PartyFilter(props: PartyFilterProps): JSX.Element {
  const { parties, everyone, shown, onShow, width } = props;
  if (width === 'narrow') return <PhoneMenu {...props} />;
  const beside: boolean = width === 'wide';
  const on = (chosen: boolean): string => (chosen ? 'bg-foreground/10' : '');
  return (
    <div role="group" aria-label="Whose notes are shown" data-testid="app-conversation-parties" className={beside ? 'flex flex-col gap-[2px]' : 'flex min-w-0 gap-[4px] overflow-x-auto'}>
      <button type="button" aria-pressed={shown === null} onClick={(): void => onShow(null)} className={`${ENTRY} shrink-0 font-medium ${on(shown === null)}`}>{visibleLine(everyone)}</button>
      {parties.map((p: ConversationParty, i: number): JSX.Element => (
        <Fragment key={p.id}>
          {beside && p.group !== null && p.group !== parties[i - 1]?.group && <h3 className="px-[10px] pt-[12px] text-xs font-semibold text-muted-foreground">{visibleLine(p.group)}</h3>}
          <button type="button" aria-label={partyLabel(p)} aria-pressed={shown === p.id} onClick={(): void => onShow(p.id)} className={`${ENTRY} ${beside ? 'w-full' : 'max-w-[260px] shrink-0'} ${on(shown === p.id)}`}><PartyWords party={p} details={beside} /></button>
        </Fragment>
      ))}
    </div>
  );
}
