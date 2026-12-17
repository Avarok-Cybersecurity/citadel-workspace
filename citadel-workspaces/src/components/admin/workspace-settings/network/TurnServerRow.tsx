/**
 * One of the workspace's TURN servers: its URLs, where it sits beside Citadel's relays, its last
 * test, an enable switch and a delete that asks first. Its credentials are never shown: the server
 * does not send them back.
 */
import { Lock, Trash2 } from 'lucide-react';
import { Repeat } from '@/components/network-path/network-path-icons';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { CREDENTIAL_COPY, PRIORITY_COPY, rowStatus, type RowStatus } from '@/lib/turn-servers/copy';
import type { TurnServerView } from '@/lib/turn-servers/types';
import { BUTTON, BUTTON_DANGER, ICON_BUTTON, ICON_TILE, MONO, MUTED, ROW } from './network-styles';

interface TurnServerRowProps {
  server: TurnServerView;
  nowMs: number;
  busy: boolean;
  confirming: boolean;
  onToggle: (enabled: boolean) => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

const TONE: Readonly<Record<RowStatus['tone'], string>> = { ok: 'bg-success', off: 'bg-muted-foreground', bad: 'bg-destructive' };

export function TurnServerRow({ server, nowMs, busy, confirming, onToggle, onAskDelete, onConfirmDelete, onCancelDelete }: TurnServerRowProps): JSX.Element {
  const status: RowStatus = rowStatus(server, nowMs);
  return (
    <div className={ROW} data-testid="network-turn-row" data-id={server.id}>
      <span className={ICON_TILE} aria-hidden="true"><Repeat className="h-[18px] w-[18px]" /></span>
      <div className="min-w-[180px] flex-1">
        <b className="block text-[13.5px] font-semibold text-foreground">{server.label}</b>
        {server.urls.map((url: string): JSX.Element => <code key={url} className={cn(MONO, 'block')}>{url}</code>)}
        <span className={cn(MUTED, 'inline-flex flex-wrap items-center gap-x-[4px]')}>
          {server.region} · {CREDENTIAL_COPY[server.credentialKind].row} ·
          <span className="inline-flex items-center gap-[3px]"><Lock className="h-[12px] w-[12px]" aria-hidden="true" />stored encrypted</span>
          · {PRIORITY_COPY[server.priority].name}
        </span>
      </div>
      <span className="inline-flex shrink-0 items-center gap-[6px] text-[12px] tabular-nums text-foreground" data-testid="network-turn-status">
        <span className={cn('h-[7px] w-[7px] rounded-full', TONE[status.tone])} aria-hidden="true" />{status.text}
      </span>
      <Switch checked={server.enabled} disabled={busy} onCheckedChange={onToggle} aria-label={`Enable ${server.label}`}
        data-testid="network-turn-enable" />
      <button type="button" className={cn(ICON_BUTTON, 'text-destructive-emphasis')} onClick={onAskDelete} disabled={busy}
        aria-label={`Delete ${server.label}`} data-testid="network-turn-delete">
        <Trash2 className="h-[14px] w-[14px]" aria-hidden="true" />
      </button>
      {confirming && (
        <div role="alert" className="flex basis-full flex-wrap items-center gap-[8px] rounded-[9px] bg-destructive/10 px-[10px] py-[8px] text-[13px] text-foreground" data-testid="network-turn-confirm">
          <span className="min-w-0 flex-1">Delete {server.label}? Members fall back to Citadel relays.</span>
          <button type="button" className={BUTTON_DANGER} onClick={onConfirmDelete} disabled={busy} data-testid="network-turn-confirm-delete">Delete</button>
          <button type="button" className={BUTTON} onClick={onCancelDelete}>Cancel</button>
        </div>
      )}
    </div>
  );
}
