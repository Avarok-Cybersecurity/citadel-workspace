/**
 * A bar as three zones, which is what most bars are: what launches (Start, the search), the open
 * windows with Tidy, and the system's end (what is suspended against the clock, a call, the VPN,
 * the time with the day). A bar says where the desktops stand (with the windows or at the
 * system's end), how big a window's plate is and where Start's menu opens; its stylesheet does
 * the rest. Everything drawn is the model's (lib/desktop/bars/bar-model.ts).
 */
import type { CSSProperties } from 'react';
import { fitVars } from '@/lib/desktop/bars/bar-spec';
import { SuspendedBoxes } from '../../looks/shell/suspended/SuspendedBoxes';
import type { StartBarProps } from '../start-bar';
import { DesksPart } from './DesksPart';
import { FindPart } from './FindPart';
import { StartPart, TidyPart } from './StartPart';
import { CallPart, ClockPart, VpnPart } from './StatusPart';
import { WindowsPart } from './WindowsPart';
import type { WindowFace } from './window-face';

export interface ZonesProps extends StartBarProps {
  readonly plate: number;
  /** What stands for a window before its name. */
  readonly face: WindowFace;
  readonly desksWith: 'windows' | 'system';
  readonly menuAt: 'start' | 'center';
}

export function Zones({ shell, model, spec, hands, plate, face, desksWith, menuAt }: ZonesProps): JSX.Element {
  const { layout } = model;
  const desks: JSX.Element = <DesksPart shell={shell} desks={model.desks} all={layout.allDesks} />;
  return (
    <nav className="sb" data-bar={spec.id} data-names={layout.names} data-search={layout.search} data-filled={model.filled} data-call={model.call !== null} data-seen={model.seen} aria-label="Taskbar" data-testid="desk-taskbar"
      style={{ ...fitVars(model.fit), '--sb-named': `${layout.namedWidth}px` } as CSSProperties}>
      <div className="sb-zone" data-zone="launch"><StartPart shell={shell} align={menuAt} /><FindPart shell={shell} as={layout.search} /></div>
      <div className="sb-zone" data-zone="windows"><WindowsPart shell={shell} model={model} plate={plate} face={face} />{layout.tidy && <TidyPart shell={shell} />}{desksWith === 'windows' && desks}</div>
      <div className="sb-zone" data-zone="system">
        {desksWith === 'system' && desks}
        <SuspendedBoxes suspended={shell.suspended} most={layout.boxes} phone={false} />
        <CallPart model={model} hands={hands} /><VpnPart model={model} hands={hands} compact={false} /><ClockPart model={model} at={shell.now} />
      </div>
    </nav>
  );
}
