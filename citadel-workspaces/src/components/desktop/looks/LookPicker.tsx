/**
 * Where a person chooses their desktop's style. It is two choices, each a group of its own: the
 * look (its surfaces, shapes and colours) and the start bar (what stands at the foot, and how it
 * behaves). Any bar goes with any look, so each group is drawn in what the other has chosen: the
 * pictures are the pair a press would give. A press uses it at once, on the windows that are
 * open, where they stand. Both choices are the person's alone, kept per account on this device.
 *
 * A look whose windows are see-through offers the plain version too, for a computer that
 * struggles with it; a person who has asked their system for less transparency gets it anyway.
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { KeptStyle } from '@/lib/desktop/desk-memory';
import { BAR_IDS, isBarId, type BarId } from '@/lib/desktop/bars/bar-spec';
import { BUILT_IN_BARS } from '@/lib/desktop/bars/builtin';
import { LOOK_IDS, type LookId, type LookSpec } from '@/lib/desktop/looks/look-spec';
import { themedSpec, type ThemePackage } from '@/lib/desktop/looks/theme-format';
import { errorLog } from '@/lib/debug-config';
import { loadLookSpecs } from '.';
import { LookPreview } from './LookPreview';
import { StyleGroup, type StyleChoice } from './StyleGroup';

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
  /** The start bar in use, and the way to another. */
  bar: BarId;
  onBar: (id: BarId) => void;
  /** Opens the App Store on its desktop themes. */
  onMore: () => void;
}

export function LookPicker({ open, onOpenChange, chosen, themes, onChoose, bar, onBar, onMore }: LookPickerProps): JSX.Element {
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
  const lookChoices: StyleChoice[] = choices.map(({ id, spec }: Choice): StyleChoice => ({ id, name: spec.name, about: spec.about, picture: <LookPreview spec={spec} bar={bar} /> }));
  const barChoices: StyleChoice[] = current === null ? [] : BAR_IDS.map((id: BarId): StyleChoice => ({ id, name: BUILT_IN_BARS[id].name, about: BUILT_IN_BARS[id].about, picture: <LookPreview spec={current} bar={id} /> }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(92dvh,760px)] max-w-[640px] flex-col" data-testid="desk-style-picker">
        <DialogHeader>
          <DialogTitle>Desktop style</DialogTitle>
          <DialogDescription>A look and a start bar, in every space. Only you see them; they are kept for your account on this device.</DialogDescription>
        </DialogHeader>
        {looks === null || inUse === null ? <p role="status" className="text-sm text-muted-foreground">Loading the styles…</p> : (
          <div className="-mx-[2px] flex min-h-0 flex-col gap-[16px] overflow-y-auto px-[2px]">
            <StyleGroup name="Look" about="Surfaces, shapes and colours." choices={lookChoices} inUse={inUse.id} testid="desk-style" onChoose={(id: string): void => onChoose({ id, plain: chosen.plain })} />
            <StyleGroup name="Start bar" about="What stands at the foot of the desktop, and how it behaves." choices={barChoices} inUse={bar} testid="desk-bar" onChoose={(id: string): void => { if (isBarId(id)) onBar(id); }} />
            {BUILT_IN_BARS[bar].note !== null && <p className="text-[12.5px] text-muted-foreground" data-testid="desk-bar-note">{BUILT_IN_BARS[bar].note}</p>}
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
