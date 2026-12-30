/**
 * The classic look: windows with gradient title bars over a ground of icons, a taskbar and a
 * two-column Start menu from md up; on a phone the launcher as the ground, one window at a time
 * and a switcher bar. Everything that makes it look so is in this folder.
 */
import './classic.css';
import type { DeskLook, DeskShellProps } from '../desk-look';
import { DeskSurface } from './DeskSurface';
import { PhoneDesk } from './PhoneDesk';
import { StartMenu } from './StartMenu';

function Wide(props: DeskShellProps): JSX.Element {
  return (
    <DeskSurface state={props.state} area={props.area} onArea={props.onArea} dispatch={props.dispatch} entryOf={props.entryOf} icons={props.entries} onOpen={props.onOpen} clock={props.clock} content={props.content}
      start={<StartMenu personName={props.personName} mark={props.mark} recents={props.recents} onPlace={props.onPlace} />} />
  );
}

function Narrow(props: DeskShellProps): JSX.Element {
  return <PhoneDesk state={props.state} onArea={props.onArea} dispatch={props.dispatch} entryOf={props.entryOf} launcher={props.launcher} mark={props.mark} content={props.content} />;
}

export const CLASSIC_LOOK: DeskLook = { id: 'classic', Wide, Narrow };
