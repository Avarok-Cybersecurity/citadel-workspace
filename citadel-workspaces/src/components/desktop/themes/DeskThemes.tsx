/**
 * The App Store's "Desktop themes": each theme with a small picture of itself drawn from its own
 * numbers, and one button that puts it on your desktop. A theme is data in the checked format
 * (lib/desktop/looks/theme-format.ts); what is listed is the client's own shelf, the themes this
 * account installed, and a theme file a person picks. A file that is not a theme is refused
 * with every reason. Installing is for yourself, on this device: nothing here reaches a server.
 */
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type MutableRefObject } from 'react';
import { Button } from '@/components/ui/button';
import type { StylePort } from '@/lib/desktop/desk-store';
import { BUILT_IN_LOOKS } from '@/lib/desktop/looks/builtin';
import { FIRST_STYLE, NO_LOOKS, installable, type KeptLooks } from '@/lib/desktop/looks/kept-looks';
import { shelfThemes, type ShelfTheme } from '@/lib/desktop/looks/shelf';
import { MAX_THEME_BYTES, readThemeFile, themedSpec, type ThemePackage, type ThemeRead } from '@/lib/desktop/looks/theme-format';
import { errorLog } from '@/lib/debug-config';
import { LookPreview } from '../looks/LookPreview';
import type { BarId } from '@/lib/desktop/bars/bar-spec';

interface DeskThemesProps {
  /** Where this account's style and themes are kept; null while nobody is signed in. */
  port: StylePort | null;
  /** The start bar the account has: a theme changes the look and leaves the bar, so each is pictured with it. */
  bar: BarId;
  /** A picked file's text. A port, so a test hands a file over without a browser's reader. */
  readText?: (file: File) => Promise<string>;
}
interface Refusal { readonly file: string; readonly faults: readonly string[] }
const textOf = (file: File): Promise<string> => file.text();

export default function DeskThemes({ port, bar, readText = textOf }: DeskThemesProps): JSX.Element {
  const [kept, setKept] = useState<KeptLooks>(NO_LOOKS);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [said, setSaid] = useState<string>('');
  const picker: MutableRefObject<HTMLInputElement | null> = useRef<HTMLInputElement | null>(null);
  const shelf: ShelfTheme[] = useMemo(shelfThemes, []);
  const reload: () => Promise<void> = useCallback(async (): Promise<void> => { if (port !== null) setKept(await port.load()); }, [port]);
  useEffect((): void => { reload().catch((error: unknown): void => errorLog('Desktop', 'the installed themes could not be read', error)); }, [reload]);

  const inUse: string = (kept.style ?? FIRST_STYLE).id;
  const mine: ThemePackage[] = kept.themes.filter((t: ThemePackage): boolean => !shelf.some((s: ShelfTheme): boolean => s.theme.id === t.id));
  const listed: ShelfTheme[] = [...shelf, ...mine.map((theme: ThemePackage): ShelfTheme => ({ theme, builtIn: false }))];
  const act = (step: (to: StylePort) => Promise<void>, done: string): void => {
    if (port === null) return;
    step(port).then(reload).then((): void => setSaid(done)).catch((error: unknown): void => { errorLog('Desktop', 'the theme was not kept on this device', error); setSaid('That could not be kept on this device.'); });
  };
  const putOn = ({ theme, builtIn }: ShelfTheme): void => act(
    (to: StylePort): Promise<void> => builtIn ? to.save({ id: theme.base, plain: kept.style?.plain ?? false }) : to.install(theme, true),
    `${theme.name} is on your desktop.`,
  );
  const picked = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file: File | undefined = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    // A file the browser cannot read (moved, or no permission) is refused like one that is not a theme: said, with the same way on.
    const unread = (error: unknown): ThemeRead => { errorLog('Desktop', 'the theme file could not be read', error); return { ok: false, faults: ['it could not be read'] }; };
    const read: ThemeRead = file.size > MAX_THEME_BYTES ? { ok: false, faults: [`it is larger than ${MAX_THEME_BYTES / 1024} KB`] } : await readText(file).then(readThemeFile, unread);
    if (read.ok && !installable(read.theme)) setRefusal({ file: file.name, faults: ['its id is one of the built-in looks’'] });
    else if (!read.ok) setRefusal({ file: file.name, faults: read.faults });
    else { setRefusal(null); putOn({ theme: read.theme, builtIn: false }); }
  };

  return (
    <div className="flex flex-col gap-[16px]" data-testid="desk-themes">
      <p className="text-sm text-muted-foreground">How your desktop looks, in every space. A theme changes shapes and spacing, never colours: those stay your workspace’s. Only you see it; it is kept for your account on this device.</p>
      <ul className="grid grid-cols-1 gap-[12px] sm:grid-cols-2 lg:grid-cols-3">
        {listed.map((entry: ShelfTheme): JSX.Element => {
          const { theme, builtIn } = entry;
          const on: boolean = inUse === (builtIn ? theme.base : theme.id);
          const installed: boolean = !builtIn && kept.themes.some((t: ThemePackage): boolean => t.id === theme.id);
          return (
            <li key={theme.id} className="flex flex-col gap-[10px] rounded-[10px] border border-border bg-card p-[10px]" data-testid="desk-theme" data-theme={theme.id} data-in-use={on}>
              <LookPreview spec={themedSpec(BUILT_IN_LOOKS[theme.base], theme)} bar={bar} />
              <div className="flex min-w-0 flex-col gap-[2px] px-[2px]">
                <h3 className="text-sm font-semibold text-foreground">{theme.name}</h3>
                <p className="text-[13px] text-muted-foreground">{theme.about}</p>
                <p className="text-[13px] text-muted-foreground">{builtIn ? 'Comes with Citadel' : `Stands on ${BUILT_IN_LOOKS[theme.base].name}`}</p>
              </div>
              <div className="mt-auto flex flex-wrap gap-[8px]">
                <Button className="min-h-[44px]" variant={on ? 'outline' : 'default'} disabled={on || port === null} onClick={(): void => putOn(entry)} data-testid="desk-theme-use">{on ? 'On your desktop' : 'Use on my desktop'}</Button>
                {installed && <Button className="min-h-[44px]" variant="ghost" onClick={(): void => act((to: StylePort): Promise<void> => to.remove(theme.id), `${theme.name} was removed.`)} data-testid="desk-theme-remove">Remove</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col gap-[8px]">
        <input ref={picker} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden onChange={(event: ChangeEvent<HTMLInputElement>): void => { void picked(event); }} data-testid="desk-theme-file" />
        <Button variant="outline" className="min-h-[44px] self-start" disabled={port === null} onClick={(): void => picker.current?.click()} data-testid="desk-theme-add">Add a theme file…</Button>
        {refusal !== null && (
          <div data-testid="desk-theme-refused">
            <RecoveryNotice recovery={recovery('desktop.theme-refused', { retry: async (): Promise<void> => { picker.current?.click(); } })} title={`“${refusal.file}” was not added.`}
              message={<ul className="list-disc pl-[18px]">{refusal.faults.map((fault: string): JSX.Element => <li key={fault}>{fault}</li>)}</ul>} />
          </div>
        )}
        <p role="status" className="min-h-[20px] text-sm text-foreground" data-testid="desk-theme-said">{said}</p>
      </div>
    </div>
  );
}
