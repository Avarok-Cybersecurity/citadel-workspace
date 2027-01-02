/**
 * A bar on a phone: one row that is always there, every part of it at least 44 px. The
 * workspace's mark opens all the apps; the search; the open windows as one chip (their plates,
 * how many, and a light for each) that opens them as a list; which desktop this is, which opens
 * the organisation; what is suspended; and a call, or else the VPN. Every bar is this row on a
 * phone; its stylesheet is what makes it its own. What each button opens is what the phone
 * already had: the launcher, the windows' sheet (looks/shell/bar/MenuSheet.tsx), the
 * organisation, a suspended app's card. What fits is lib/desktop/bars/phone-fit.ts's.
 */
import { useState, type CSSProperties } from 'react';
import type { BarDo, BarMenu, BarRow } from '@/lib/desktop/bar/bar-menus';
import { STANDING_WORDS, type BarDesk, type BarWindow } from '@/lib/desktop/bars/bar-state';
import { phoneLayout, phoneVars, type PhoneLayout } from '@/lib/desktop/bars/phone-fit';
import type { DeskWindow } from '@/lib/desktop/window-types';
import { LAUNCHER_ENTRY, type DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import { MenuSheet } from '../../looks/shell/bar/MenuSheet';
import { SuspendedBoxes } from '../../looks/shell/suspended/SuspendedBoxes';
import type { StartBarProps } from '../start-bar';
import { FindPart } from './FindPart';
import { CallPart, VpnPart } from './StatusPart';
import { slideMark } from './use-slides';

const PLATE: number = 28;
const frontFirst = (a: BarWindow, b: BarWindow): number => Number(b.standing === 'front') - Number(a.standing === 'front') || a.id - b.id;

export function PhoneFoot({ shell, model, spec, hands }: StartBarProps): JSX.Element {
  const { state, entryOf, dispatch, mark, org, suspended, area, strip } = shell;
  const [listed, setListed] = useState<boolean>(false);
  const here: BarDesk | undefined = model.desks.find((d: BarDesk): boolean => d.id === strip.current);
  const launcher: DeskWindow | undefined = state.windows.find((w: DeskWindow): boolean => w.app.kind === 'launcher');
  // The mark is the launcher's own way in, so it is not one of the windows listed beside it.
  const windows: BarWindow[] = model.windows.filter((w: BarWindow): boolean => w.id !== launcher?.id).sort(frontFirst);
  const front: BarWindow | undefined = model.windows.find((w: BarWindow): boolean => w.standing === 'front');
  const entry = (id: number): DeskEntry => { const win: DeskWindow | undefined = state.windows.find((w: DeskWindow): boolean => w.id === id); return win === undefined ? LAUNCHER_ENTRY : entryOf(win); };
  const fit: PhoneLayout = phoneLayout({ widthPx: area?.w ?? 0, insetMost: spec.phone.inset, windows: windows.length, suspended: suspended.boxes.length > 0, call: model.call !== null, vpn: model.vpn !== null });
  const number: number = here?.number ?? 1;
  const menu: BarMenu = {
    id: 'windows', label: 'Open windows',
    rows: windows.map((w: BarWindow): BarRow => ({ kind: 'item', id: `window-${w.id}`, label: w.name, keys: [], mark: w.standing === 'front' ? 'radio' : 'none', note: STANDING_WORDS[w.standing], off: null, do: { kind: 'desk', action: { kind: 'focus', id: w.id } } })),
  };
  const asks: boolean = windows.some((w: BarWindow): boolean => w.standing === 'asking');
  const words: string = `${windows.length === 1 ? '1 open window' : `${windows.length} open windows`}${front !== undefined && front.id !== launcher?.id ? `. ${front.name} is in front` : ''}${asks ? '. One is waiting for you' : ''}`;
  // Where the person is, not whether the map is open: that is aria-pressed's to say.
  const place: string = `The organisation. You are on ${here?.name ?? 'your desktop'}, desktop ${number} of ${model.desks.length}`;
  return (
    <nav className="sb" data-bar={spec.id} data-phone="true" aria-label="Start bar" data-testid="desk-switcher" style={{ ...phoneVars(), '--sb-inset': `${fit.inset / 2}px`, height: `${spec.phone.height}px` } as CSSProperties}>
      <button type="button" className="sb-ctl sb-start" data-testid="desk-start" aria-pressed={launcher !== undefined && front?.id === launcher.id} onClick={(): void => dispatch({ kind: 'open', app: { kind: 'launcher' }, reuse: true })} aria-label="All apps" title="All apps">{mark}</button>
      <FindPart shell={shell} as="icon" />
      {fit.plates > 0 && (
        <button type="button" className="sb-ctl sb-stack" {...slideMark('window', windows.map((w: BarWindow): number => w.id))} aria-haspopup="dialog" aria-expanded={listed} aria-label={words} data-testid="desk-windows" onClick={(): void => setListed(true)}>
          <span className="sb-plates" aria-hidden="true">{windows.slice(0, fit.plates).map((w: BarWindow): JSX.Element => <DeskGlyph key={w.id} entry={entry(w.id)} size={PLATE} />)}</span>
          {fit.count && <b className="sb-count" aria-hidden="true">{windows.length}</b>}
          {asks && <i className="sb-dot" aria-hidden="true"><b /></i>}
          <i className="sb-light" aria-hidden="true">{windows.slice(0, 5).map((w: BarWindow): JSX.Element => <s key={w.id} data-standing={w.standing} />)}</i>
        </button>
      )}
      <button type="button" className="sb-ctl sb-org" aria-pressed={org.open} onClick={(): void => org.set(!org.open)} aria-label={place} data-testid="desk-org-button">
        <i aria-hidden="true">{number}</i>{fit.deskWords && <span aria-hidden="true">of {model.desks.length}</span>}
      </button>
      <span className="sb-spring" />
      {/* One box on a phone: the app itself when one is suspended, the list of them when several are. */}
      <SuspendedBoxes suspended={suspended} most={1} phone />
      {model.call !== null ? <CallPart model={model} hands={hands} /> : <VpnPart model={model} hands={hands} compact />}
      <MenuSheet open={listed} onOpenChange={setListed} entry={entry(front?.id ?? windows[0]?.id ?? -1)} menu={menu} onDo={(what: BarDo): void => { if (what.kind === 'desk') dispatch(what.action); }} />
    </nav>
  );
}
