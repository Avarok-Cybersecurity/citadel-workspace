/**
 * Settings → Network, for admins (10 §10.9): the workspace's nodes that say they are VPN servers,
 * each with who runs it, where (if stated), what it records and whether it is online; per row,
 * "Advertise to members", which is the whole admin policy, and its place in the order; who sees
 * them (roles with Use VPN); and whether relays may carry VPN traffic when nothing else connects:
 * Citadel's on a hosted workspace, the TURN servers a self-hosted one added (none added, no switch).
 * Whether servers that follow the workspace keep connection records is a switch of its own.
 * Saved whole, through the workspace server (lib/vpn/advertise-port.ts). A server whose build has
 * no VPN says so, and the card is that one sentence.
 */
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { VpnAdvertisePolicy, VpnServerCandidate } from 'citadel-workspace-client-ts';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import { settingsPath } from '@/lib/settings/sections';
import { cn } from '@/lib/utils';
import { movedBy, withAdvertised } from '@/lib/vpn/advertise';
import type { VpnPolicyAnswer, VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { ADVERTISE_COPY } from '@/lib/vpn/copy';
import { noServerVpnSentence } from '@/lib/vpn/server-vpn';
import { keptByDefault } from '@/lib/vpn/records';
import { KEEP_COPY } from '@/lib/vpn/records-copy';
import { useVpnServers, type VpnServersState } from './use-vpn-servers';
import { CARD, CARD_HEAD, ICON_BUTTON, MUTED, ROW } from './network-styles';

function Row({ server, policy, saving, onSave }: { server: VpnServerCandidate; policy: VpnAdvertisePolicy; saving: boolean; onSave: (next: VpnAdvertisePolicy) => void }): JSX.Element {
  const at: number = policy.advertised.indexOf(server.cid);
  const id: string = `vpn-advertise-${server.cid}`;
  return (
    <li className={ROW} data-testid="vpn-advertise-row">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium">{server.label}</p>
        <p className={MUTED}>{[ADVERTISE_COPY.runBy(server.operator), server.region, keptByDefault(server.keeps.by_default)].filter((p: string | null): p is string => p !== null).join(' · ')}</p>
        <p className={cn('text-xs', server.online ? 'text-success-emphasis' : 'text-muted-foreground')}>{server.online ? ADVERTISE_COPY.online : ADVERTISE_COPY.offline}</p>
      </div>
      {at >= 0 && (
        <div className="flex shrink-0 items-center gap-[4px]">
          <button type="button" className={ICON_BUTTON} disabled={saving || at === 0} aria-label={ADVERTISE_COPY.moveUp(server.label)} onClick={(): void => onSave(movedBy(policy, server.cid, -1))}><ArrowUp className="h-[14px] w-[14px]" aria-hidden="true" /></button>
          <button type="button" className={ICON_BUTTON} disabled={saving || at === policy.advertised.length - 1} aria-label={ADVERTISE_COPY.moveDown(server.label)} onClick={(): void => onSave(movedBy(policy, server.cid, 1))}><ArrowDown className="h-[14px] w-[14px]" aria-hidden="true" /></button>
        </div>
      )}
      <div className="flex w-full items-center justify-between gap-[12px]">
        <Label htmlFor={id} className="cursor-pointer text-sm">{ADVERTISE_COPY.advertise}</Label>
        <Switch id={id} aria-label={ADVERTISE_COPY.advertiseRow(server.label)} checked={at >= 0} disabled={saving}
          onCheckedChange={(on: boolean): void => onSave(withAdvertised(policy, server.cid, on))} />
      </div>
    </li>
  );
}

interface BodyProps { answer: VpnPolicyAnswer; saving: boolean; onSave: (next: VpnAdvertisePolicy) => void; onKeepRecords: (on: boolean) => void }

function Body({ answer, saving, onSave, onKeepRecords }: BodyProps): JSX.Element {
  const { policy, candidates, hosted, own_turn, records_default } = answer;
  return (
    <>
      {hosted && <p className={`m-0 px-[16px] pt-[12px] ${MUTED}`} data-testid="vpn-advertise-hosted">{ADVERTISE_COPY.hosted}</p>}
      <p className={`m-0 px-[16px] pt-[12px] ${MUTED}`}>{ADVERTISE_COPY.intro}</p>
      {candidates.length === 0
        ? <p className="m-0 px-[16px] py-[12px] text-sm text-muted-foreground" data-testid="vpn-advertise-empty">{ADVERTISE_COPY.empty}</p>
        : <ul className="m-0 list-none p-0" aria-label={ADVERTISE_COPY.title}>{candidates.map((s: VpnServerCandidate): JSX.Element => <Row key={s.cid.toString()} server={s} policy={policy} saving={saving} onSave={onSave} />)}</ul>}
      {policy.advertised.length > 1 && <p className={`m-0 px-[16px] ${MUTED}`}>{ADVERTISE_COPY.order}</p>}
      <p className="m-0 px-[16px] py-[8px] text-sm">{ADVERTISE_COPY.shownTo} <Link className="font-medium underline underline-offset-2" to={settingsPath('members', true)}>{ADVERTISE_COPY.roles}</Link></p>
      {!hosted && !own_turn
        ? <p className={`m-0 px-[16px] pb-[12px] ${MUTED}`} data-testid="vpn-no-own-turn">{ADVERTISE_COPY.noOwnTurn}</p>
        : <div className={ROW}>
          <div className="min-w-0 flex-1 space-y-[2px]">
            <Label htmlFor="vpn-through-relays" className="cursor-pointer text-sm font-medium">{ADVERTISE_COPY.throughRelays(hosted)}</Label>
            <p className={MUTED} id="vpn-through-relays-why">{ADVERTISE_COPY.throughRelaysWhy(hosted)}</p>
          </div>
          <Switch id="vpn-through-relays" aria-describedby="vpn-through-relays-why" checked={policy.allow_citadel_relays} disabled={saving}
            onCheckedChange={(allow_citadel_relays: boolean): void => onSave({ ...policy, allow_citadel_relays })} />
        </div>}
      <div className={cn(ROW, 'border-t border-border')}>
        <div className="min-w-0 flex-1 space-y-[2px]">
          <Label htmlFor="vpn-keep-records" className="cursor-pointer text-sm font-medium">{KEEP_COPY.title}</Label>
          <p className={MUTED} id="vpn-keep-records-what">{KEEP_COPY.workspace}</p>
        </div>
        <Switch id="vpn-keep-records" aria-describedby="vpn-keep-records-what" checked={records_default} disabled={saving} onCheckedChange={onKeepRecords} />
      </div>
    </>
  );
}

export function VpnServersCard({ api, hosted }: { api: VpnPolicyApi; hosted: boolean | null }): JSX.Element {
  const held: VpnServersState = useVpnServers(api);
  const say = (sent: Promise<string | null>, title: string, again: () => void): void => {
    sent.then((failed: string | null): void => {
      if (failed !== null) recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => again() }), { title, description: failed });
    }, (): void => undefined);
  };
  const save = (next: VpnAdvertisePolicy): void => say(held.save(next), ADVERTISE_COPY.saveFailed, (): void => save(next));
  const keepRecords = (on: boolean): void => say(held.keepRecords(on), KEEP_COPY.notSaved, (): void => keepRecords(on));
  return (
    <section className={CARD} aria-labelledby="vpn-advertise-title" data-testid="vpn-advertise-card">
      <div className={CARD_HEAD}><h3 id="vpn-advertise-title" className="m-0 text-base font-semibold">{ADVERTISE_COPY.title}</h3></div>
      {held.noVpn !== null
        ? <p className={`m-0 px-[16px] py-[14px] ${MUTED}`} data-testid="vpn-advertise-no-vpn">{noServerVpnSentence(held.noVpn, { hosted, managesNetwork: true })}</p>
        : held.problem !== null
        ? <RecoveryNotice recovery={recovery('panel.unreadable', { retry: async (): Promise<void> => held.reload() })} message={held.problem} />
        : held.answer === undefined
          ? <p role="status" className={`m-0 px-[16px] py-[14px] ${MUTED}`}>{ADVERTISE_COPY.reading}</p>
          : <Body answer={held.answer} saving={held.saving} onSave={save} onKeepRecords={keepRecords} />}
    </section>
  );
}
