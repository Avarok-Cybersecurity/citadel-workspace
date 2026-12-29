/**
 * The admins' VPN policy as the workspace server holds it: read on mount, and after each change the
 * whole policy and candidate list the server answered with. Nothing is shown as advertised until
 * the server says.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { VpnAdvertisePolicy } from 'citadel-workspace-client-ts';
import { describeFailure } from '@/lib/failure-message';
import { VpnPolicyRefusedError, VpnUnknownToServerError, type VpnPolicyAnswer, type VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { ADVERTISE_COPY } from '@/lib/vpn/copy';

export interface VpnServersState {
  answer: VpnPolicyAnswer | undefined;
  /** Why the last read failed, in words. */
  problem: string | null;
  /** The server has no VPN (built without it, or older than it): the card is one sentence and nothing else. */
  noVpn: 'not-built' | 'older' | null;
  saving: boolean;
  reload: () => void;
  /** Resolves with why the save failed, or null when the server answered with the policy. */
  save: (policy: VpnAdvertisePolicy) => Promise<string | null>;
}

export function useVpnServers(api: VpnPolicyApi): VpnServersState {
  const [answer, setAnswer] = useState<VpnPolicyAnswer | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [noVpn, setNoVpn] = useState<'not-built' | 'older' | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const generation: MutableRefObject<number> = useRef<number>(0);

  const reload: () => void = useCallback((): void => {
    const mine: number = ++generation.current;
    setProblem(null);
    api.read().then(
      (read: VpnPolicyAnswer): void => { if (mine === generation.current) setAnswer(read); },
      (e: unknown): void => {
        if (mine !== generation.current) return;
        if (e instanceof VpnPolicyRefusedError && e.refusal === 'NotBuilt') setNoVpn('not-built');
        else if (e instanceof VpnUnknownToServerError) setNoVpn('older');
        else setProblem(describeFailure(e, ADVERTISE_COPY.readFailed));
      },
    );
  }, [api]);
  useEffect((): (() => void) => {
    reload();
    return (): void => { generation.current += 1; };
  }, [reload]);

  const save: (policy: VpnAdvertisePolicy) => Promise<string | null> = useCallback(async (policy: VpnAdvertisePolicy): Promise<string | null> => {
    setSaving(true);
    try {
      setAnswer(await api.save(policy));
      return null;
    } catch (e: unknown) {
      return describeFailure(e, ADVERTISE_COPY.saveFailed);
    } finally {
      setSaving(false);
    }
  }, [api]);

  return { answer, problem, noVpn, saving, reload, save };
}
