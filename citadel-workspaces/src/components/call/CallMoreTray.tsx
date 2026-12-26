/**
 * A phone's other call controls, one tap behind More: in flow below the header, pushing the
 * conversation down rather than floating over it. Labelled, 44px, and every detail a desktop
 * tooltip would carry (the path, the speaker) is written out here.
 */
import { useState, type ReactNode } from 'react';
import { Activity, Gauge, MonitorUp, MonitorX, Settings, Video, VideoOff, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import type { CallMediaKinds } from '@/types/p2p-commands';
import type { ControlAvailability } from './call-control-availability';
import { CALL_BUTTON_SIZE, CallToggleButton } from './CallToggleButton';
import { CallOutputList, outputControlOffered } from './CallOutputControl';

interface CallMoreTrayProps {
  id: string;
  media: CallMediaKinds;
  camera: ControlAvailability;
  share: ControlAvailability;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onOpenVideoSettings: () => void;
  /** The conversation's settings; absent where there are none to open. */
  onOpenSettings?: () => void;
  path: ChatPathLabel | null;
  /** Opens the network path dialog from the path line; absent where it is not wired up. */
  onOpenPath?: () => void;
  /** Opens the call's health readout (CallHealthDialog). */
  onOpenHealth: () => void;
  /** Closes the tray: any choice made here is the end of the errand. */
  onDone: () => void;
}

function Slot({ caption, children }: { caption: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex min-h-[64px] min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-1 rounded-xl bg-surface/60 py-1 text-xs text-foreground">
      {children}
      <span aria-hidden="true">{caption}</span>
    </div>
  );
}

function PlainButton({ label, onClick, Icon, testId, expanded }: { label: string; onClick: () => void; Icon: typeof Gauge; testId: string; expanded?: boolean }): JSX.Element {
  return (
    <Button variant="ghost" size="icon" onClick={onClick} aria-label={label} aria-expanded={expanded} data-testid={testId}
      className={`${CALL_BUTTON_SIZE.phone} rounded-full bg-surface text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]`}>
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}

export function CallMoreTray({ id, media, camera, share, onToggleCamera, onToggleScreenShare, onOpenVideoSettings, onOpenSettings, path, onOpenPath, onOpenHealth, onDone }: CallMoreTrayProps): JSX.Element {
  const [outputsOpen, setOutputsOpen] = useState<boolean>(false);
  const after = (act: () => void) => (): void => { act(); onDone(); };
  return (
    <div id={id} className="border-b border-border bg-primary/5 px-3 pb-[10px] pt-2" data-testid="call-more-tray">
      {/* One row of equal columns, however many controls this call offers (4 to 6): none is left alone on a second row. */}
      <div className="flex gap-[6px]" data-testid="call-more-row">
        {outputControlOffered() && (
          <Slot caption="Speaker"><PlainButton label="Speaker" Icon={Volume2} testId="call-output" expanded={outputsOpen} onClick={(): void => setOutputsOpen(!outputsOpen)} /></Slot>
        )}
        <Slot caption="Share">
          <CallToggleButton active={media.screen} onClick={after(onToggleScreenShare)} disabled={!share.usable && !media.screen} disabledReason={share.reason}
            testId="call-toggle-screen" label="Screen share" OnIcon={MonitorX} OffIcon={MonitorUp} tone="media" size="phone" />
        </Slot>
        <Slot caption="Camera">
          <CallToggleButton active={media.video} onClick={after(onToggleCamera)} disabled={!camera.usable} disabledReason={camera.reason}
            testId="call-toggle-camera" label="Camera" OnIcon={Video} OffIcon={VideoOff} tone="media" size="phone" />
        </Slot>
        <Slot caption="Quality"><PlainButton label="Video quality" Icon={Gauge} testId="call-video-settings" onClick={after(onOpenVideoSettings)} /></Slot>
        <Slot caption="Health"><PlainButton label="Call health" Icon={Activity} testId="call-health-open" onClick={after(onOpenHealth)} /></Slot>
        {onOpenSettings && <Slot caption="Settings"><PlainButton label="Chat settings" Icon={Settings} testId="call-chat-settings" onClick={after(onOpenSettings)} /></Slot>}
      </div>
      {outputsOpen && <CallOutputList onChosen={onDone} />}
      {path !== null && onOpenPath === undefined && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="call-tray-path">
          {path.text}{path.kind === 'relayed' ? ', still end-to-end encrypted' : ''}
        </p>
      )}
      {path !== null && onOpenPath !== undefined && (
        <button type="button" onClick={after(onOpenPath)} aria-haspopup="dialog" data-testid="call-tray-path"
          className="mt-2 min-h-[44px] text-left text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {path.text}{path.kind === 'relayed' ? ', still end-to-end encrypted' : ''} · Show the network path
        </button>
      )}
    </div>
  );
}
