/**
 * Where the app will appear, on the consent step: a switch for each surface that can be turned
 * off here (surfaces.ts `switchesAt`), all on to start. A switch is locked while turning it off
 * would leave the app drawn nowhere it is being installed.
 */
import type { AppSurface } from 'citadel-workspace-client-ts';
import { Switch } from '@/components/ui/switch';
import { SURFACE_LABEL } from '@/lib/citadel-apps/surfaces';

interface SurfaceChoiceProps {
  /** The switches to show. */
  switches: readonly AppSurface[];
  /** Every declared surface drawn where it is being installed. */
  here: readonly AppSurface[];
  off: readonly AppSurface[];
  onToggle: (surface: AppSurface, on: boolean) => void;
}

const sentenceCase = (label: string): string => label.replace(/^./, (c: string): string => c.toUpperCase());

export function SurfaceChoice({ switches, here, off, onToggle }: SurfaceChoiceProps): JSX.Element | null {
  if (switches.length === 0) return null;
  const stillOn: number = here.filter((s: AppSurface): boolean => !off.includes(s)).length;
  return (
    <fieldset className="flex flex-col gap-[4px]" data-testid="apps-consent-surfaces">
      <legend className="mb-[4px] text-sm font-medium text-foreground">It will appear as</legend>
      {switches.map((surface: AppSurface) => {
        const on: boolean = !off.includes(surface);
        const id: string = `apps-surface-${surface}`;
        return (
          <div key={surface} className="flex min-h-[44px] items-center gap-[12px] text-sm text-foreground">
            <Switch id={id} checked={on} disabled={on && stillOn === 1} onCheckedChange={(next: boolean): void => onToggle(surface, next)} data-testid={id} />
            <label htmlFor={id} className="break-words">{sentenceCase(SURFACE_LABEL[surface])}</label>
          </div>
        );
      })}
    </fieldset>
  );
}
