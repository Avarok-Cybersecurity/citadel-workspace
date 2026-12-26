/** Whether the workspace's server has VPN (lib/vpn/server-vpn.ts), asked when the section opens and on `askAgain`. */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { askServerVpn, type ServerVpn } from '@/lib/vpn/server-vpn';

export interface ServerVpnHeld {
  server: ServerVpn;
  askAgain: () => void;
}

export function useServerVpn(api: VpnPolicyApi | null): ServerVpnHeld {
  const [server, setServer] = useState<ServerVpn>('asking');
  const generation: MutableRefObject<number> = useRef<number>(0);
  const askAgain: () => void = useCallback((): void => {
    const mine: number = ++generation.current;
    setServer('asking');
    if (api === null) return;
    void askServerVpn(api).then((answer: ServerVpn): void => { if (mine === generation.current) setServer(answer); });
  }, [api]);
  useEffect((): (() => void) => {
    askAgain();
    return (): void => { generation.current += 1; };
  }, [askAgain]);
  return { server, askAgain };
}
