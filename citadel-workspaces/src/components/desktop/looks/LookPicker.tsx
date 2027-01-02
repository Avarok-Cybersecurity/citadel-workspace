/**
 * Where a person chooses their desktop's style: the looks side by side, each with a live preview,
 * one press to use it. It applies at once, to the windows that are open, where they stand. The
 * choice is theirs alone and is kept with their desktops, per account on this device.
 *
 * A look whose windows are see-through offers the plain version too, for a computer that
 * struggles with it; a person who has asked their system for less transparency gets it anyway.
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { KeptStyle } from '@/lib/desktop/desk-memory';
import { LOOK_IDS, type LookId, type LookSpec } from '@/lib/desktop/looks/look-spec';
import { themedSpec, type ThemePackage } from '@/lib/desktop/looks/theme-format';
import { errorLog } from '@/lib/debug-config';
import { loadLookSpecs } from '.';
import { LookPreview } from './LookPreview';

type Specs = { readonly [K in LookId]: LookSpec };
/** One thing to choose: a built-in look under its own name, or an installed theme under its id. */
interface Choice { readonly id: string; readonly spec: LookSpec }
interface LookPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chosen: KeptStyle;
  /** The themes this account installed (App Store, "Desktop themes"). */
  themes: readonly ThemePackage[];
  onChoose: (style: KeptStyle) => void;
  /** Opens the App Store on its desktop themes. */
  onMore: () => void;
}

export function LookPicker({ open, onOpenChange, chosen, themes, onChoose, onMore }: LookPickerProps): JSX.Element {
  const [looks, setLooks] = useState<Specs | null>(null);
  useEffect((): (() => void) | undefined => {
    if (!open || looks !== null) return undefined;
    let live: boolean = true;
    loadLookSpecs().then((all: Specs): void => { if (live) setLooks(all); }).catch((error: unknown): void => errorLog('Desktop', 'the desktop styles could not be loaded', error));
    return (): void => { live = false; };
  }, [open, looks]);
  const choices: Choice[] = looks === null ? [] : [
    ...LOOK_IDS.map((id: LookId): Choice => ({ id, spec: looks[id] })),
    ...themes.map((theme: ThemePackage): Choice => ({ id: theme.id, spec: themedSpec(looks[theme.base], theme) })),
  ];
  const inUse: Choice | null = choices.find((c: Choice): boolean => c.id === chosen.id) ?? choices[0] ?? null;
  const current: LookSpec | null = inUse?.spec ?? null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[620px]" data-testid="desk-style-picker">
        <DialogHeader>
          <DialogTitle>Desktop style</DialogTitle>
          <DialogDescription>How your desktop looks, in every space. Only you see it; it is kept for your account on this device.</DialogDescription>
        </DialogHeader>
        {looks === null ? <p role="status" className="text-sm text-muted-foreground">Loading the styles…</p> : (
          <div role="radiogroup" aria-label="Desktop style" className="grid max-h-[60vh] grid-cols-1 gap-[10px] overflow-y-auto p-[2px] sm:grid-cols-3">
            {choices.map(({ id, spec }: Choice): JSX.Element => {
              const on: boolean = inUse?.id === id;
              return (
                <button key={id} type="button" role="radio" aria-checked={on} data-testid={`desk-style-${id}`} onClick={(): void => onChoose({ id, plain: chosen.plain })}
                  className="flex min-h-[44px] flex-col gap-[8px] rounded-[10px] border border-border bg-card p-[8px] text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-primary aria-checked:ring-2 aria-checked:ring-primary">
                  <LookPreview spec={spec} />
                  <span className="flex flex-col px-[2px]"><span className="text-sm font-semibold text-foreground">{spec.name}{on ? ' · in use' : ''}</span><span className="text-[12.5px] text-muted-foreground">{spec.about}</span></span>
                </button>
              );
            })}
          </div>
        )}
        {current !== null && current.tokens.glass < 100 && (
          <label className="flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm text-foreground">
            <input type="checkbox" className="h-[18px] w-[18px] accent-[hsl(var(--primary))]" checked={chosen.plain} onChange={(event): void => onChoose({ id: inUse?.id ?? chosen.id, plain: event.target.checked })} data-testid="desk-style-plain" />
            <span>Solid windows<span className="block text-[12.5px] text-muted-foreground">No see-through. Easier on a slow computer.</span></span>
          </label>
        )}
        <Button variant="outline" className="min-h-[44px] self-start" onClick={onMore} data-testid="desk-style-more">More themes in the App Store</Button>
      </DialogContent>
    </Dialog>
  );
}
