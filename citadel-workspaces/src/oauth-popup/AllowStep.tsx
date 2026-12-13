/**
 * Step two: what the app asks for, one switch per grant. Only what the kernel offers as available
 * can be switched; the rest is shown with the reason it cannot be given.
 */
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { GRANT_COPY, UNAVAILABLE_COPY, type GrantCopy } from './consent-copy';
import type { ConsentView, ExternalGrant, GrantOffer } from './wire-types';

export interface AllowStepProps {
  readonly view: ConsentView;
  readonly chosen: ReadonlySet<ExternalGrant>;
  readonly busy: boolean;
  readonly onToggle: (grant: ExternalGrant) => void;
  readonly onAllow: () => void;
  readonly onDeny: () => void;
}

function AppIcon({ view }: { readonly view: ConsentView }): JSX.Element {
  if (view.app_icon_webp_base64 !== null) {
    return <img src={`data:image/webp;base64,${view.app_icon_webp_base64}`} alt="" className="h-[48px] w-[48px] rounded-[14px] object-cover" />;
  }
  return (
    <span aria-hidden="true" className="flex h-[48px] w-[48px] items-center justify-center rounded-[14px] bg-primary text-[18px] font-bold text-primary-foreground">
      {Array.from(view.app_name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

function homepageHost(view: ConsentView): string {
  try {
    return new URL(view.app_homepage).host;
  } catch {
    return view.app_homepage;
  }
}

function GrantRow({ offer, on, busy, onToggle }: { readonly offer: GrantOffer; readonly on: boolean; readonly busy: boolean; readonly onToggle: (g: ExternalGrant) => void }): JSX.Element {
  const copy: GrantCopy = GRANT_COPY[offer.grant];
  const id: string = `grant-${offer.grant.replace('.', '-')}`;
  const available: boolean = offer.state === 'Available';
  const detail: string = offer.state === 'Available' ? copy.detail : UNAVAILABLE_COPY[offer.state];
  return (
    <li className="flex items-center gap-[12px] border-t border-border px-[14px] py-[11px] first:border-t-0">
      <span className="flex min-w-0 flex-1 flex-col">
        <label htmlFor={id} className="text-[14px] font-medium">{copy.label}</label>
        <span id={`${id}-detail`} className="text-[12px] text-muted-foreground">{detail}</span>
      </span>
      <Switch id={id} checked={available && on} disabled={!available || busy} aria-describedby={`${id}-detail`}
        onCheckedChange={() => onToggle(offer.grant)} />
    </li>
  );
}

export function AllowStep({ view, chosen, busy, onToggle, onAllow, onDeny }: AllowStepProps): JSX.Element {
  const anyOn: boolean = view.grants.some((offer) => offer.state === 'Available' && chosen.has(offer.grant));
  return (
    <div className="flex flex-col gap-[12px]" aria-busy={busy}>
      <div className="flex justify-center"><AppIcon view={view} /></div>
      <div className="text-center">
        <h1 className="text-[19px] font-semibold">Allow {view.app_name}?</h1>
        <p className="mt-[6px] text-[13px] leading-[1.5] text-muted-foreground">
          Signed in as <strong className="font-medium text-foreground">{view.signed_in_name || view.signed_in_as}</strong> to {view.workspace_name}
        </p>
        <p className="mt-[2px] text-[13px] text-muted-foreground">
          From <a href={view.app_homepage} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[24px] items-center text-link underline-offset-4 hover:underline">{homepageHost(view)}</a>
        </p>
      </div>
      {view.app_description !== '' && <p className="text-[13px] leading-[1.5]">{view.app_description}</p>}
      <ul className="flex flex-col overflow-hidden rounded-[12px] border border-border" aria-label={`What ${view.app_name} asks for`}>
        {view.grants.map((offer) => <GrantRow key={offer.grant} offer={offer} on={chosen.has(offer.grant)} busy={busy} onToggle={onToggle} />)}
      </ul>
      <p className="text-[12px] leading-[1.5] text-muted-foreground">
        {view.app_name} can never do more than you can in this workspace. If your role changes, its access shrinks with it.
      </p>
      <div className="flex gap-[10px]">
        <Button type="button" variant="outline" className="h-[46px] flex-1 rounded-[11px] text-[15px]" disabled={busy} onClick={onDeny}>Cancel</Button>
        <Button type="button" className="h-[46px] flex-1 rounded-[11px] text-[15px] font-semibold" disabled={busy || !anyOn} onClick={onAllow}>
          {busy ? 'Allowing…' : 'Allow'}
        </Button>
      </div>
    </div>
  );
}
