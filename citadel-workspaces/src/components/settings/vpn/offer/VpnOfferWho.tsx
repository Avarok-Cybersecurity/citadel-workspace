/** Who may use the connection: these people, or everybody the workspace lets use VPN. */
import type { VpnOffer } from 'citadel-internal-service-wasm-client';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { chosenPeople, personNamed, toEverybody, withPeople, withPerson, type OfferPerson } from '@/lib/vpn/offer';
import { OFFER_COPY, personLine } from '@/lib/vpn/offer-copy';

interface Props {
  offer: VpnOffer;
  known: readonly OfferPerson[];
  workspace: string;
  saving: boolean;
  onChange: (next: VpnOffer) => void;
}

const LINE: string = 'flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm text-foreground md:min-h-[32px]';

export function VpnOfferWho({ offer, known, workspace, saving, onChange }: Props): JSX.Element {
  const everybody: boolean = toEverybody(offer);
  const chosen: readonly bigint[] = chosenPeople(offer);
  const gone: OfferPerson[] = chosen.filter((cid: bigint): boolean => !known.some((p: OfferPerson): boolean => p.cid === cid)).map((cid: bigint): OfferPerson => personNamed(cid, known));
  const people: readonly OfferPerson[] = [...known, ...gone];
  return (
    <fieldset className="min-w-0 space-y-[4px]" data-testid="vpn-offer-who">
      <legend className="text-sm font-medium text-foreground">{OFFER_COPY.who}</legend>
      <RadioGroup value={everybody ? 'everybody' : 'chosen'} disabled={saving} className="gap-0" aria-label={OFFER_COPY.who}
        onValueChange={(to: string): void => onChange(to === 'everybody' ? { ...offer, to: 'Everybody' } : withPeople(offer, []))}>
        <label className={LINE}><RadioGroupItem value="chosen" /><span>{OFFER_COPY.chosen}</span></label>
        {!everybody && (
          <ul className="pl-[34px]" aria-label={OFFER_COPY.chosen}>
            {people.length === 0 && <li className="text-sm text-muted-foreground">{OFFER_COPY.nobodyKnown}</li>}
            {people.map((p: OfferPerson): JSX.Element => (
              <li key={p.cid.toString()}>
                <label className={LINE}>
                  <Checkbox checked={chosen.includes(p.cid)} disabled={saving} onCheckedChange={(on: boolean | 'indeterminate'): void => onChange(withPerson(offer, p.cid, on === true))} />
                  <span className="min-w-0 break-words">{personLine(p)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <label className={LINE}><RadioGroupItem value="everybody" /><span>{OFFER_COPY.everybody(workspace)}</span></label>
      </RadioGroup>
    </fieldset>
  );
}
