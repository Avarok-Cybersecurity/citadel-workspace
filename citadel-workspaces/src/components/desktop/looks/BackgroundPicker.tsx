/**
 * Where a person chooses what is behind this desktop: the ground its style draws, one of the drawn
 * backgrounds, or a picture of their own. It applies at once, to this space's desktop alone. The
 * swatches are the backgrounds themselves (shell/ground.css), so each is what will be drawn.
 */
import { useId, useRef, useState, type RefObject, type ChangeEvent, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { errorLog } from '@/lib/debug-config';
import type { BarId } from '@/lib/desktop/bars/bar-spec';
import { BACKGROUNDS } from '@/lib/desktop/icon-places';
import type { BackgroundId, DeskBackground } from '@/lib/desktop/window-types';
import type { DeskPicture } from '../use-desk-picture';
import { useLook } from './look-context';
import { LookPreview } from './LookPreview';
import './shell/ground.css';

interface BackgroundPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chosen: DeskBackground | null;
  onChoose: (background: DeskBackground | null) => void;
  picture: DeskPicture;
  /** The start bar the person has, drawn in the picture of their style. */
  bar: BarId;
}

const PICTURES: string = 'image/png,image/jpeg,image/webp,image/gif,image/avif';
const CARD: string = 'flex min-h-[44px] flex-col gap-[6px] rounded-[10px] border border-border bg-card p-[6px] text-left text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-primary aria-checked:ring-2 aria-checked:ring-primary';

export function BackgroundPicker({ open, onOpenChange, chosen, onChoose, picture, bar }: BackgroundPickerProps): JSX.Element {
  const { spec } = useLook();
  const field: string = useId();
  const chooser: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const calm: boolean = chosen?.calm ?? false;
  const swatch = (id: BackgroundId, name: string, shown: ReactNode): JSX.Element => (
    <button key={id} type="button" role="radio" aria-checked={chosen?.id === id} aria-label={name} className={CARD} onClick={(): void => onChoose({ id, calm })} data-testid={`desk-background-${id}`}>
      <span aria-hidden="true" className="desk-swatch relative block w-full overflow-hidden rounded-[6px] border border-border">{shown}</span>{name}
    </button>
  );
  const take = (event: ChangeEvent<HTMLInputElement>): void => {
    const file: File | undefined = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    picture.keep(file).then((why: string | null): void => { setProblem(why); if (why === null) onChoose({ id: 'picture', calm }); })
      .catch((error: unknown): void => { errorLog('Desktop', 'a picture for the desktop was not kept', error); setProblem('This picture could not be kept on this device.'); });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[620px]" data-testid="desk-background-picker">
        <DialogHeader>
          <DialogTitle>Background</DialogTitle>
          <DialogDescription>What is behind this desktop. Only you see it; it is kept for your account on this device.</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="Background" className="grid max-h-[60vh] grid-cols-2 gap-[10px] overflow-y-auto p-[2px] sm:grid-cols-4">
          <button type="button" role="radio" aria-checked={chosen === null} className={CARD} onClick={(): void => onChoose(null)} data-testid="desk-background-own"><span className="desk-swatch block overflow-hidden rounded-[6px]"><LookPreview spec={spec} bar={bar} /></span>As the style draws it</button>
          {BACKGROUNDS.map(({ id, name }: (typeof BACKGROUNDS)[number]): JSX.Element => swatch(id, name, <span className="desk-paper" data-background={id} />))}
          {picture.url !== null && swatch('picture', 'Your picture', <span className="desk-paper" style={{ backgroundImage: `url("${picture.url}")` }} />)}
        </div>
        <label htmlFor={field} className="flex min-h-[44px] self-start cursor-pointer items-center rounded-md border border-border px-[14px] text-sm font-medium text-foreground focus-within:ring-2 focus-within:ring-ring hover:bg-muted">
          Choose a picture of your own…
          <input ref={chooser} id={field} type="file" accept={PICTURES} className="sr-only" onChange={take} data-testid="desk-background-file" />
        </label>
        {problem !== null && <div data-testid="desk-background-refused"><RecoveryNotice recovery={recovery('desktop.picture-refused', { retry: async (): Promise<void> => { chooser.current?.click(); } })} title="The background is as it was." message={problem} /></div>}
        {chosen !== null && (
          <label className="flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm text-foreground">
            <input type="checkbox" className="h-[18px] w-[18px] accent-[hsl(var(--primary))]" checked={calm} onChange={(event): void => onChoose({ id: chosen.id, calm: event.target.checked })} data-testid="desk-background-calm" />
            <span>Calm it<span className="block text-[12.5px] text-muted-foreground">Shaded, so your icons and windows stand out.</span></span>
          </label>
        )}
      </DialogContent>
    </Dialog>
  );
}
