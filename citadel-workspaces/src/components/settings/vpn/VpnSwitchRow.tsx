/**
 * The first row (10 §10.2–10.4): "VPN" with its sentence and the switch, a state pill beside the
 * title, one sentence under it and the actions a request carries. Where the switch cannot be used
 * it is disabled with one reason and at most one way out. State changes are announced once in a
 * polite live region; a countdown's ticking is not announced. On a phone the switch stays on the
 * title line and the sentence wraps under (every target sized in px: the root is 14px).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { VpnAction, VpnView } from 'citadel-internal-service-wasm-client';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AgentDownloadLink } from '@/components/agent-setup/AgentDownloadLink';
import { settingsPath } from '@/lib/settings/sections';
import type { TopologyGraph } from '@/lib/network-path/model';
import { whyBlocked, type Blocked, type BlockedAction } from '@/lib/vpn/availability';
import { ACTION_COPY, BLOCKED_COPY, failureSentence, STATE_COPY, VPN_COPY } from '@/lib/vpn/copy';
import { agentActionFor, describeState, recordsWaiting, serverLabel, type StateLine, type StateTone, type StateAction } from '@/lib/vpn/state';
import { daysOf } from '@/lib/vpn/records';
import { RECORDS_COPY } from '@/lib/vpn/records-copy';
import { withoutFigures } from '@/lib/vpn/tray';
import { changedTo } from '@/lib/vpn/path';
import type { LivePath } from '@/lib/vpn/live';
import { SETTING_BLOCK } from '../setting-row';
import { noServerVpnSentence } from '@/lib/vpn/server-vpn';
import type { VpnHeld } from './use-vpn';
import { addressNoticeId, VpnAddressNotice } from './VpnOwnTraffic';
import type { ServerVpnHeld } from './use-server-vpn';

interface Props {
  view: VpnView;
  held: VpnHeld;
  workspace: string;
  managesNetwork: boolean;
  serverVpn: ServerVpnHeld;
  hosted: boolean | null;
  graph: TopologyGraph | null;
  path: LivePath;
  onEnabled: (enabled: boolean) => void;
  onChooseAnother: () => void;
  onAct: (action: VpnAction) => void;
  /** An answer about records after which the VPN goes on. */
  onGoOn: (action: VpnAction) => void;
}

const TONE: Readonly<Record<StateTone, string>> = {
  neutral: 'bg-muted text-foreground',
  good: 'bg-success/10 text-success-emphasis',
  warn: 'bg-warning/10 text-foreground',
  bad: 'bg-destructive/10 text-destructive',
};
const LINK: string = 'inline-flex min-h-[44px] items-center text-sm font-medium text-foreground underline underline-offset-2 md:min-h-[24px]';

/** Seconds tick only while a countdown is shown. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState<number>(Date.now());
  useEffect((): (() => void) | undefined => {
    if (!ticking) return undefined;
    const timer: ReturnType<typeof setInterval> = setInterval((): void => setNow(Date.now()), 1_000);
    return (): void => clearInterval(timer);
  }, [ticking]);
  return ticking ? now : Date.now();
}

/** The blocked lines whose way out is the agent preparing its helper again (PrepareHelper). */
type HelperAction = Extract<BlockedAction, 'allow' | 'update' | 'retry-helper'>;
const HELPER_LABEL: Readonly<Record<HelperAction, string>> = { allow: BLOCKED_COPY.allow, update: BLOCKED_COPY.update, 'retry-helper': BLOCKED_COPY.retryHelper };

function BlockedLine({ blocked, busy, onAct, onAskAgain }: { blocked: Blocked; busy: boolean; onAct: (action: VpnAction) => void; onAskAgain: () => void }): JSX.Element {
  return (
    <div className="space-y-[2px]" data-testid="vpn-blocked">
      <p className="text-xs text-muted-foreground">{blocked.sentence}</p>
      {blocked.more !== null && <p className="text-xs text-muted-foreground">{blocked.more}</p>}
      {blocked.action === 'get-app' && <AgentDownloadLink>{BLOCKED_COPY.noDeviceAction}</AgentDownloadLink>}
      {blocked.action === 'open-network' && <Link className={LINK} to={settingsPath('network', true)}>{BLOCKED_COPY.openNetwork}</Link>}
      {blocked.action === 'ask-again' && <Button type="button" variant="outline" size="sm" className="min-h-[44px] md:min-h-[32px]" onClick={onAskAgain}>{BLOCKED_COPY.askAgain}</Button>}
      {blocked.action !== null && blocked.action in HELPER_LABEL && (
        <Button type="button" variant="outline" size="sm" className="min-h-[44px] md:min-h-[32px]" disabled={busy} onClick={(): void => onAct('PrepareHelper')}>
          {HELPER_LABEL[blocked.action as HelperAction]}
        </Button>
      )}
    </div>
  );
}

const ACTION_LABEL: Readonly<Record<StateAction, string>> = {
  'turn-off': ACTION_COPY.turnOff, cancel: ACTION_COPY.cancel, 'choose-another': ACTION_COPY.chooseAnother, 'try-again': ACTION_COPY.tryAgain,
  pause: ACTION_COPY.pause, resume: ACTION_COPY.resume, continue: ACTION_COPY.continue, 'open-system-settings': ACTION_COPY.openSystemSettings,
  'keep-using': RECORDS_COPY.keepUsing, 'records-off': RECORDS_COPY.offForMe,
};

export function VpnSwitchRow({ view, held, workspace, managesNetwork, serverVpn, hosted, graph, path, onEnabled, onChooseAnother, onAct, onGoOn }: Props): JSX.Element {
  const { state } = view.status;
  // Absent from an older agent, null where the system has no such command.
  const command: string | null = view.turn_off_command ?? null;
  const counting: boolean = typeof state === 'object' && ('Reconnecting' in state || 'Paused' in state);
  const nowMs: number = useNow(counting);
  const line: StateLine = describeState(view.status, view.offered, {
    workspace, onlyNetworks: view.settings.send_through !== 'All', nowMs, receivedAtMs: held.receivedAtMs, rttMs: path.shown === 'path' ? path.rttMs : null, noServerVpn: noServerVpnSentence(serverVpn.server, { hosted, managesNetwork }),
  });
  const blocked: Blocked | null = whyBlocked({ support: view.support, offeredCount: view.offered.length, serverVpn: serverVpn.server, hosted, workspace, managesNetwork, refusal: held.refusal });
  const refusal: string | null = held.refusal !== null && blocked === null ? failureSentence(held.refusal, workspace) : null;
  const on: boolean = view.settings.enabled;
  const recorded: number | null = daysOf(view.records.kept);
  const server: string = serverLabel(view.offered, view.status.server) ?? VPN_COPY.aServer;
  // Announced once per state, without the ticking figures.
  const announced: string = STATE_COPY.announce(counting ? withoutFigures(line.pill) : line.pill, counting ? null : line.sentence);
  const act = (action: StateAction): void => {
    const agent: VpnAction | null = agentActionFor(action, recordsWaiting(view.status, view.offered));
    if (agent !== null) (action === 'keep-using' || action === 'records-off' ? onGoOn : onAct)(agent);
    else if (action === 'choose-another') onChooseAnother();
    else onEnabled(action === 'try-again');
  };
  return (
    <div className={SETTING_BLOCK} data-testid="vpn-switch-row" data-on={on}>
      <div className="flex items-start justify-between gap-[16px]">
        <div className="min-w-0 space-y-[4px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <Label htmlFor="vpn-switch" className="cursor-pointer font-medium text-foreground">{VPN_COPY.title}</Label>
            <span data-testid="vpn-pill" className={cn('rounded-full px-[8px] py-[1px] text-xs font-medium tabular-nums', TONE[line.tone])}>{line.pill}</span>
          </div>
          <p className="text-xs text-muted-foreground">{VPN_COPY.what(server)}</p>
          <VpnAddressNotice view={view} />
          {line.sentence !== null && <p className="text-sm text-foreground" data-testid="vpn-sentence">{line.sentence}</p>}
          {recorded !== null && <p className="text-sm text-foreground" data-testid="vpn-recording">{RECORDS_COPY.recording(recorded)}</p>}
          {command !== null && line.pill === STATE_COPY.blocked && (
            <p className="break-words text-xs text-muted-foreground" data-testid="vpn-off-without-agent">{STATE_COPY.withoutTheAgent.before}<code>{command}</code>{STATE_COPY.withoutTheAgent.after}</p>
          )}
          {view.may_come_back === true && <p className="text-sm text-foreground" data-testid="vpn-may-come-back">{STATE_COPY.mayComeBack}</p>}
          {held.pathNote !== null && path.shown === 'path' && <p className="text-xs text-muted-foreground" data-testid="vpn-path-note">{changedTo(graph, held.pathNote)}</p>}
          {blocked !== null && blocked.sentence !== line.sentence && <BlockedLine blocked={blocked} busy={held.saving} onAct={onAct} onAskAgain={serverVpn.askAgain} />}
          {refusal !== null && <p className="text-xs text-destructive" data-testid="vpn-refusal">{refusal}</p>}
        </div>
        <Switch id="vpn-switch" aria-describedby={addressNoticeId(view)} checked={on} disabled={(blocked !== null && !on) || held.saving} onCheckedChange={onEnabled} />
      </div>
      {line.actions.length > 0 && (
        <div className="flex flex-wrap gap-[8px]">
          {line.actions.map((a: StateAction): JSX.Element => (
            <Button key={a} type="button" variant="outline" size="sm" className="min-h-[44px] md:min-h-[32px]" disabled={held.saving} onClick={(): void => act(a)}>{ACTION_LABEL[a]}</Button>
          ))}
        </div>
      )}
      <p role="status" aria-live="polite" className="sr-only">{announced}</p>
    </div>
  );
}
