/**
 * Where the app will appear, on the consent step: one switch for each surface its manifest
 * declares that is drawn where it is being installed, all on to start. The last one on cannot be
 * turned off, since an install that appears nowhere it could is refused.
 */
import type { AppSurface } from 'citadel-workspace-client-ts';
import { Switch } from '@/components/ui/switch';
import { SURFACE_LABEL } from '@/lib/citadel-apps/surfaces';

interface SurfaceChoiceProps {
  offered: readonly AppSurface[];
  off: readonly AppSurface[];
  onToggle: (surface: AppSurface, on: boolean) => void;
}

export function SurfaceChoice({ offered, off, onToggle }: SurfaceChoiceProps): JSX.Element | null {
  if (offered.length === 0) return null;
  const onCount: number = offered.filter((s: AppSurface): boolean => !off.includes(s)).length;
  return (
    <fieldset className="flex flex-col gap-[4px]" data-testid="apps-consent-surfaces">
      <legend className="mb-[4px] text-sm font-medium text-foreground">It will appear as</legend>
      {offered.map((surface: AppSurface) => {
        const on: boolean = !off.includes(surface);
        const id: string = `apps-surface-${surface}`;
        return (
          <div key={surface} className="flex min-h-[44px] items-center gap-[12px] text-sm text-foreground">
            <Switch id={id} checked={on} disabled={on && onCount === 1} onCheckedChange={(next: boolean): void => onToggle(surface, next)} data-testid={id} />
            <label htmlFor={id} className="break-words">{SURFACE_LABEL[surface].replace(/^./, (c: string): string => c.toUpperCase())}</label>
          </div>
        );
      })}
    </fieldset>
  );
}
