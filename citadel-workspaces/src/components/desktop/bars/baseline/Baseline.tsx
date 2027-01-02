/**
 * Baseline: the familiar bar across the whole foot, drawn as the top bar's twin: the same
 * surface, no lines, one shape of control, and a light on the edge under what is running. Start
 * in the corner, then the search, the windows by name, Tidy; at the far end the desktops, what
 * is suspended against the clock, a call, the VPN, and the time with the day.
 */
import type { CSSProperties } from 'react';
import { fitVars } from '@/lib/desktop/bars/bar-spec';
import { SuspendedBoxes } from '../../looks/shell/suspended/SuspendedBoxes';
import { DesksPart } from '../parts/DesksPart';
import { FindPart } from '../parts/FindPart';
import { StartPart, TidyPart } from '../parts/StartPart';
import { CallPart, ClockPart, VpnPart } from '../parts/StatusPart';
import { WindowsPart } from '../parts/WindowsPart';
import type { StartBarProps } from '../start-bar';

const PLATE: number = 24;

export function Baseline({ shell, model, spec, hands }: StartBarProps): JSX.Element {
  const { layout } = model;
  return (
    <nav className="sb" data-bar={spec.id} data-names={layout.names} data-filled={model.filled} aria-label="Taskbar" data-testid="desk-taskbar"
      style={{ ...fitVars(model.fit), '--sb-named': `${layout.namedWidth}px` } as CSSProperties}>
      <div className="sb-zone" data-zone="launch"><StartPart shell={shell} align="start" /><FindPart shell={shell} as={layout.search} /></div>
      <div className="sb-zone" data-zone="windows"><WindowsPart shell={shell} model={model} plate={PLATE} />{layout.tidy && <TidyPart shell={shell} />}</div>
      <div className="sb-zone" data-zone="system">
        <DesksPart shell={shell} desks={model.desks} all={layout.allDesks} />
        <SuspendedBoxes suspended={shell.suspended} most={layout.boxes} phone={false} />
        <CallPart model={model} hands={hands} /><VpnPart model={model} hands={hands} compact={false} /><ClockPart model={model} at={shell.now} />
      </div>
    </nav>
  );
}
