/** Who may use the connection: the people and the spaces chosen here, or everybody the workspace lets use VPN. */
import type { VpnOffer } from 'citadel-internal-service-wasm-client';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  chosenPeople, chosenSpaces, personNamed, spaceNamed, toEverybody, withChosenOnly, withPerson, withSpace, type OfferChoices, type OfferPerson, type OfferSpace,
} from '@/lib/vpn/offer';
import { OFFER_COPY, personLine } from '@/lib/vpn/offer-copy';

interface Props {
  offer: VpnOffer;
  known: OfferChoices;
  spacesLabel: string;
  workspace: string;
  saving: boolean;
  onChange: (next: VpnOffer) => void;
}

const LINE: string = 'flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm text-foreground md:min-h-[32px]';

interface Choice { key: string; line: string; on: boolean; set: (on: boolean) => void }

function Choices({ title, choices, saving }: { title: string; choices: readonly Choice[]; saving: boolean }): JSX.Element | null {
  if (choices.length === 0) return null;
  return (
    <div className="pl-[34px]">
      <p className="text-xs text-muted-foreground" aria-hidden="true">{title}</p>
      <ul aria-label={title}>
        {choices.map(({ key, line, on, set }: Choice): JSX.Element => (
          <li key={key}>
            <label className={LINE}>
              <Checkbox aria-label={line} checked={on} disabled={saving} onCheckedChange={(next: boolean | 'indeterminate'): void => set(next === true)} />
              <span className="min-w-0 break-words">{line}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** `known`, then the chosen ones it lacks: what was chosen can always be taken off. */
const alsoChosen = <T, Id>(known: readonly T[], idOf: (t: T) => Id, chosen: readonly Id[], named: (id: Id) => T): T[] =>
  [...known, ...chosen.filter((id: Id): boolean => !known.some((t: T): boolean => idOf(t) === id)).map(named)];

export function VpnOfferWho({ offer, known, spacesLabel, workspace, saving, onChange }: Props): JSX.Element {
  const everybody: boolean = toEverybody(offer);
  const people: Choice[] = alsoChosen(known.people, (p: OfferPerson): bigint => p.cid, chosenPeople(offer), (cid: bigint): OfferPerson => personNamed(cid, known.people))
    .map((p: OfferPerson): Choice => ({ key: p.cid.toString(), line: personLine(p), on: chosenPeople(offer).includes(p.cid), set: (on: boolean): void => onChange(withPerson(offer, p.cid, on)) }));
  const spaces: Choice[] = alsoChosen(known.spaces, (s: OfferSpace): string => s.id, chosenSpaces(offer), (id: string): OfferSpace => spaceNamed(id, known.spaces))
    .map((s: OfferSpace): Choice => ({ key: s.id, line: s.label, on: chosenSpaces(offer).includes(s.id), set: (on: boolean): void => onChange(withSpace(offer, s.id, on)) }));
  return (
    <fieldset className="min-w-0 space-y-[4px]" data-testid="vpn-offer-who">
      <legend className="text-sm font-medium text-foreground">{OFFER_COPY.who}</legend>
      <RadioGroup value={everybody ? 'everybody' : 'chosen'} disabled={saving} className="gap-0" aria-label={OFFER_COPY.who}
        onValueChange={(to: string): void => onChange(to === 'everybody' ? { ...offer, to: 'Everybody' } : withChosenOnly(offer))}>
        <label className={LINE}><RadioGroupItem value="chosen" /><span>{OFFER_COPY.chosen}</span></label>
        {!everybody && (
          <>
            {people.length === 0 && <p className="pl-[34px] text-sm text-muted-foreground">{OFFER_COPY.nobodyKnown}</p>}
            <Choices title={OFFER_COPY.people} choices={people} saving={saving} />
            <Choices title={spacesLabel} choices={spaces} saving={saving} />
          </>
        )}
        <label className={LINE}><RadioGroupItem value="everybody" /><span>{OFFER_COPY.everybody(workspace)}</span></label>
      </RadioGroup>
    </fieldset>
  );
}
