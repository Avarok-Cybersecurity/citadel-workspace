/**
 * The notch in the middle of the bar: plain black, as high as the bar, with the place's name, who
 * can see it, and the way in and out of full screen. Pointed at or reached by key it grows and
 * offers sharing and finding; pressed, it opens onto the path and the same things by name. While
 * the desktop is shared a faint light moves along inside its lower edge. On a phone it stands at
 * the head of the ground, and is always grown.
 */
import { useId, type FocusEvent } from 'react';
import { ChevronDown, ChevronRight, Maximize, Network, Search } from 'lucide-react';
import { CitadelMark } from '@/components/brand/CitadelMark';
import { Minimize, MonitorUp } from '@/components/desktop/desktop-icons';
import type { PaneFullscreen } from '@/hooks/use-pane-fullscreen';
import type { NotchView } from '@/lib/desktop/bar/bar-room';
import type { MapStep } from '@/lib/desktop/desk-map';
import type { Sharing } from '../../../ground-model';
import type { NotchHand } from './use-notch';
import './notch.css';

interface NotchProps {
  hand: NotchHand;
  /** What this desktop is called, and the spaces over it, outermost first. */
  name: string;
  above: readonly MapStep[];
  sharing: Sharing | null;
  screen: PaneFullscreen | null;
  widthPx: number;
  phone: boolean;
  onFind: () => void;
  onDesk: (nodeId: string) => void;
}

/** What others see of a shared desktop: that, and nothing more, is what sharing it means. */
const SEEN: string = 'Others see which apps you have open here';

export function Notch({ hand, name, above, sharing, screen, widthPx, phone, onFind, onDesk }: NotchProps): JSX.Element {
  const { view: at, tell, place } = hand;
  const view: NotchView = phone && at === 'rest' ? 'grown' : at;
  const body: string = useId();
  const shared: boolean = sharing?.mode === 'read';
  const wide: boolean = view !== 'rest';
  const open: boolean = view === 'menu' || view === 'hint';
  const toggle: (() => void) | null = sharing === null ? null : (): void => sharing.set(shared ? 'off' : 'read');
  const fill: (() => void) | null = screen === null ? null : screen.on ? screen.leave : screen.enter;
  const fillName: string = screen?.on === true ? 'Leave full screen' : 'Full screen';
  const Fill: typeof Maximize = screen?.on === true ? Minimize : Maximize;
  const find = (): void => { tell('close'); onFind(); };
  // A press leaves the keyboard on what was pressed: only the keyboard's own arrival counts as reaching it.
  const onFocus = (event: FocusEvent<HTMLElement>): void => { if (event.target.matches(':focus-visible')) tell('reached'); };
  const onBlur = (event: FocusEvent<HTMLElement>): void => { if (!event.currentTarget.contains(event.relatedTarget)) tell('left'); };
  return (
    <div className="desk-notch-slot" data-phone={phone}>
      {view === 'menu' && <div aria-hidden="true" className="desk-notch-scrim" onPointerDown={(): void => tell('close')} />}
      <section className="desk-notch" aria-label="This desktop" data-testid="desk-notch" data-view={view} data-wide={wide} data-open={open} data-live={shared} style={{ width: `${widthPx}px` }}
        onPointerEnter={(event): void => { if (event.pointerType !== 'touch') tell('near'); }} onPointerLeave={(): void => tell('away')} onFocus={onFocus} onBlur={onBlur}>
        <div className="desk-notch-top">
          <button ref={place} type="button" className="desk-notch-place" aria-expanded={view === 'menu'} aria-controls={view === 'menu' ? body : undefined} aria-label={`${name}, ${shared ? 'shared' : 'private'} desktop`} onClick={(): void => tell('press')} data-testid="desk-notch-place">
            <span aria-hidden="true" className="desk-notch-mark"><CitadelMark size={16} label={null} /></span><span className="truncate">{name}</span>{wide && view !== 'hint' && <ChevronDown aria-hidden className="h-[14px] w-[14px] flex-none" />}
          </button>
          {view !== 'menu' && view !== 'hint' && <span className="desk-notch-sign" data-testid="desk-notch-sign" title={shared ? SEEN : 'Only you see it'}><i aria-hidden="true" data-on={shared} />{shared ? 'Shared' : 'Private'}</span>}
          {wide && view !== 'hint' && toggle !== null && <button type="button" className="desk-notch-do" aria-label="Let others see which apps are open" title={shared ? SEEN : 'Share which apps you have open'} aria-pressed={shared} onClick={toggle} data-testid="desk-notch-share"><MonitorUp aria-hidden /></button>}
          {wide && view !== 'hint' && <button type="button" className="desk-notch-do" aria-label="Find an app" title="Find an app (/)" onClick={find} data-testid="desk-notch-find"><Search aria-hidden /></button>}
          {!open && fill !== null && (!phone || screen?.on === true) && <button type="button" className="desk-notch-do" aria-label={fillName} title={`${fillName} (F)`} aria-pressed={screen?.on === true} onClick={fill} data-testid="desk-notch-screen"><Fill aria-hidden /></button>}
        </div>
        <div className="desk-notch-fold"><div>
          {view === 'menu' && (
            <div id={body} className="desk-notch-body" data-testid="desk-notch-body">
              <nav className="desk-notch-path" aria-label="Where this desktop is">
                <Network aria-hidden />
                {above.map((step: MapStep): JSX.Element => <span key={step.nodeId} className="contents"><button type="button" title={`${step.name}: go to its desktop`} onClick={(): void => { tell('close'); onDesk(step.nodeId); }} data-testid="desk-notch-step">{step.name}</button><ChevronRight aria-hidden /></span>)}
                <b aria-current="page">{name}</b>
              </nav>
              {toggle === null
                ? <p className="desk-notch-row"><MonitorUp aria-hidden /><span>Only you can see this desktop</span><small>Private</small></p>
                : <button type="button" className="desk-notch-row" aria-pressed={shared} title={SEEN} onClick={toggle} data-testid="desk-notch-share-row"><MonitorUp aria-hidden /><span>Share which apps are open</span><small>{shared ? 'Sharing is on' : 'Sharing is off'}</small></button>}
              <button type="button" className="desk-notch-row" onClick={find}><Search aria-hidden /><span>Find an app</span>{!phone && <kbd aria-hidden="true">/</kbd>}</button>
              {fill !== null && <button type="button" className="desk-notch-row" onClick={(): void => { tell('close'); fill(); }}><Fill aria-hidden /><span>{fillName}</span>{!phone && <kbd aria-hidden="true">F</kbd>}{!phone && screen?.on === true && <kbd aria-hidden="true">Esc</kbd>}</button>}
            </div>
          )}
          {view === 'hint' && <p role="status" className="desk-notch-hint" data-testid="desk-notch-hint"><kbd>Esc</kbd>once more leaves full screen</p>}
        </div></div>
        <span aria-hidden="true" className="desk-notch-edge" />
      </section>
    </div>
  );
}
