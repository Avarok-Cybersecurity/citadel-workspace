/**
 * One of the workspace's TURN servers: its URLs, where it sits beside Citadel's relays, its state,
 * Test connection and what it found, new credentials, an enable switch and a delete that asks first.
 * Its credentials are never shown: the server does not send them back.
 */
import type { ReactNode } from 'react';
import { KeyRound, Lock, Trash2 } from 'lucide-react';
import type { WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import { Repeat } from '@/components/network-path/network-path-icons';
import { CountryFlag } from '@/components/network-path/CountryFlag';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { CREDENTIALS_STORED, credentialText, NO_CREDENTIALS, PRIORITY_COPY, ROTATE_ADVICE, rowStatus, type RowStatus } from '@/lib/turn-servers/copy';
import { RowName } from './RowName';
import { TurnUrl } from './TurnUrl';
import { BUTTON, BUTTON_DANGER, ICON_BUTTON, ICON_TILE, MONO, MUTED, ROW } from './network-styles';

/** What the row has open beneath it. */
export type RowOpen = 'none' | 'confirm-delete' | 'new-credentials';

interface TurnServerRowProps {
  server: WorkspaceTurnServer;
  /** Its controls on a line of their own under it, whatever the width. */
  stacked: boolean;
  busy: boolean;
  /** Opens its details on the map; null where it is not on it, or in those details. */
  onDetails: (() => void) | null;
  open: RowOpen;
  onOpen: (open: RowOpen) => void;
  onToggle: (enabled: boolean) => void;
  onConfirmDelete: () => void;
  /** Test connection; it works on a disabled server too. */
  onTest: () => void;
  testing: boolean;
  /** What the last test found, drawn under the row. */
  result: ReactNode;
  /** The new-credentials form, drawn under the row when it is open. */
  children?: ReactNode;
}

const TONE: { readonly [K in RowStatus['tone']]: string } = { ok: 'bg-success', off: 'bg-muted-foreground', warn: 'bg-warning', bad: 'bg-destructive' };

function CredentialsNotice({ server, onEnter }: { server: WorkspaceTurnServer; onEnter: () => void }): JSX.Element | null {
  const text: string | null = !server.has_credentials ? NO_CREDENTIALS : server.rotate_advised ? ROTATE_ADVICE : null;
  if (text === null) return null;
  return (
    <div className="flex basis-full flex-wrap items-center gap-[8px] rounded-[9px] border border-warning/45 bg-warning/10 px-[10px] py-[8px] text-[13px] text-foreground" data-testid="network-turn-credentials-notice">
      <span className="min-w-0 flex-1">{text}</span>
      <button type="button" className={BUTTON} onClick={onEnter}>Enter new credentials</button>
    </div>
  );
}

export function TurnServerRow({ server, stacked, busy, onDetails, open, onOpen, onToggle, onConfirmDelete, onTest, testing, result, children }: TurnServerRowProps): JSX.Element {
  const status: RowStatus = rowStatus(server);
  return (
    <div className={ROW} data-testid="network-turn-row" data-id={server.id}>
      <span className={ICON_TILE} aria-hidden="true"><Repeat className="h-[18px] w-[18px]" /></span>
      <div className={cn('min-w-[180px] flex-1', stacked && 'basis-[calc(100%-46px)]')}>
        <RowName name={server.label} onOpen={onDetails} />
        {server.urls.map((url: string): JSX.Element => <code key={url} className={cn(MONO, 'block')}><TurnUrl url={url} /></code>)}
        <span className={cn(MUTED, 'inline-flex flex-wrap items-center gap-x-[4px]')}>
          <CountryFlag code={server.country} />{server.region !== null && `${server.region} · `}{credentialText(server)} ·
          {server.has_credentials && <span className="inline-flex items-center gap-[3px]"><Lock className="h-[12px] w-[12px]" aria-hidden="true" />{CREDENTIALS_STORED} ·</span>}
          {' '}{PRIORITY_COPY[server.priority].name}
        </span>
      </div>
      <span className="inline-flex shrink-0 items-center gap-[6px] text-[12px] text-foreground" data-testid="network-turn-status">
        <span className={cn('h-[7px] w-[7px] rounded-full', TONE[status.tone])} aria-hidden="true" />{status.text}
      </span>
      {/* One group, so the controls wrap together under a narrow row instead of one at a time. */}
      <div className="flex shrink-0 items-center gap-[8px]">
        <button type="button" className={BUTTON} onClick={onTest} disabled={testing || busy} aria-label={`Test ${server.label}`} data-testid="network-turn-test">
          {testing ? 'Testing…' : 'Test'}
        </button>
        <button type="button" className={ICON_BUTTON} onClick={(): void => onOpen(open === 'new-credentials' ? 'none' : 'new-credentials')} disabled={busy}
          aria-label={`New credentials for ${server.label}`} aria-expanded={open === 'new-credentials'} data-testid="network-turn-credentials">
          <KeyRound className="h-[14px] w-[14px]" aria-hidden="true" />
        </button>
        <Switch checked={server.enabled} disabled={busy} onCheckedChange={onToggle} aria-label={`Enable ${server.label}`} data-testid="network-turn-enable" />
        <button type="button" className={cn(ICON_BUTTON, 'text-destructive-emphasis')} onClick={(): void => onOpen('confirm-delete')} disabled={busy}
          aria-label={`Delete ${server.label}`} data-testid="network-turn-delete">
          <Trash2 className="h-[14px] w-[14px]" aria-hidden="true" />
        </button>
      </div>
      {result}
      {open !== 'new-credentials' && <CredentialsNotice server={server} onEnter={(): void => onOpen('new-credentials')} />}
      {open === 'new-credentials' && children}
      {open === 'confirm-delete' && (
        <div role="alert" className="flex basis-full flex-wrap items-center gap-[8px] rounded-[9px] bg-destructive/10 px-[10px] py-[8px] text-[13px] text-foreground" data-testid="network-turn-confirm">
          <span className="min-w-0 flex-1">Delete {server.label}? Members fall back to Citadel relays.</span>
          <button type="button" className={BUTTON_DANGER} onClick={onConfirmDelete} disabled={busy} data-testid="network-turn-confirm-delete">Delete</button>
          <button type="button" className={BUTTON} onClick={(): void => onOpen('none')}>Cancel</button>
        </div>
      )}
    </div>
  );
}
