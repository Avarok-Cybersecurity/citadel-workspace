/** One desktop's ground, live: its icons, its files and its background, with the apps of the place it stands in. */
import { useEffect, useMemo } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { MapStep } from '@/lib/desktop/desk-map';
import type { DeskPlace, GroundDo } from '@/lib/desktop/desk-actions';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { FILES_ENTRY, LAUNCHER_ENTRY, type DeskEntry } from './desk-entries';
import { useDeskPorts, type DeskPorts } from './desk-ports';
import type { FilesAsk } from './FilesWindow';
import type { GroundModel, Sharing } from './ground-model';
import type { BarId } from '@/lib/desktop/bars/bar-spec';
import { BackgroundPicker } from './looks/BackgroundPicker';
import type { GroundHand } from './looks/shell/bar/bar-shell';
import { DeskGround } from './looks/shell/DeskGround';
import { DeskPaper } from './looks/shell/DeskPaper';
import { useDeskEntries, type DeskEntries } from './use-desk-entries';
import { useDeskFiles, type DeskFiles } from './use-desk-files';
import { useDeskGround } from './use-desk-ground';
import { useDeskPicture, type DeskPicture } from './use-desk-picture';
import type { Desk } from './use-desks';

export interface GroundHostProps {
  desk: Desk; account: bigint | null; here: InstallsHere; reaching: readonly AppInstall[]; path: readonly MapStep[]; phone: boolean;
  /** Whether the look stands its apps on the ground. */
  icons: boolean;
  backing: boolean; onBacking: (open: boolean) => void;
  askFiles: (to: FilesAsk['to']) => void; onPlace: (place: DeskPlace) => void; tabFor: (entry: DeskEntry) => (() => void) | null;
  sharing: Sharing | null;
  /** Told what the ground can do now, and null when it goes: the desktop's bar offers the same (looks/shell/bar). */
  onHand: (id: string, hand: GroundHand | null) => void;
  /** The start bar in use: the background's chooser draws the style with it. */
  bar: BarId;
}
const NONE: readonly string[] = [];

export function DeskGroundHost({ desk, account, here, reaching, path, phone, icons, backing, onBacking, askFiles, onPlace, tabFor, sharing, onHand, bar }: GroundHostProps): JSX.Element {
  const ports: DeskPorts = useDeskPorts();
  const { dispatch, memory } = desk;
  const { apps, installed }: DeskEntries = useDeskEntries(reaching, NONE);
  const entries: readonly DeskEntry[] = useMemo((): DeskEntry[] => [FILES_ENTRY, LAUNCHER_ENTRY, ...apps], [apps]);
  const files: DeskFiles = useDeskFiles({ ports, account, here, path, desk, installed, dispatch, askFiles });
  const picture: DeskPicture = useDeskPicture({ pictures: ports.pictures, account, nodeId: desk.id, wanted: backing || memory.desk.background?.id === 'picture' });
  const ground: GroundModel = useDeskGround({ id: desk.id, desk: memory.desk, area: desk.area, phone, dispatch, entries, folder: files.folder, creatable: files.creatable, picture: picture.url, onOpen: (entry: DeskEntry): void => dispatch({ kind: 'open', app: entry.app, reuse: true }), onFile: files.open, onPlace, tabFor, sharing });
  useEffect((): void => onHand(desk.id, { rows: ground.groundRows, run: (what: GroundDo): void => ground.run(what, null) }));
  useEffect((): (() => void) => (): void => onHand(desk.id, null), [desk.id, onHand]);
  return (
    <>
      <DeskPaper background={ground.background} picture={ground.picture} />
      {icons && desk.area !== null && <DeskGround ground={ground} phone={phone} />}
      <BackgroundPicker open={backing} onOpenChange={onBacking} chosen={memory.desk.background} onChoose={(to): void => dispatch({ kind: 'background', to })} picture={picture} bar={bar} />
    </>
  );
}
