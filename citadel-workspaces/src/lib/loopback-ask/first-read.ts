/**
 * Chrome's local-network permission, read once before the first render and told to the ask store
 * (loopback-ask.ts), so the first screen's card knows from its first frame whether "Allow access
 * to Citadel Agent" is coming and holds its place (AllowAccess). Read later, by the pill's hook
 * after the card had painted, the block's shape arrived a frame late and moved the card down by its
 * height. The hook goes on reading it after this (use-loopback-access.ts).
 *
 * Bounded by FIRST_READ_WAIT_MS, so a browser slow to answer cannot hold the page: the read then
 * lands when it lands, as before.
 */
import { accessForPage, readLoopbackAccess, type LoopbackAccessReading } from '@/lib/loopback-permission';
import { tellLoopbackAsk } from './loopback-ask';

export const FIRST_READ_WAIT_MS: number = 100;

export function readLoopbackAccessFirst(permissions: Permissions | undefined, pageHost: string, waitMs: number): Promise<void> {
  const read: Promise<void> = readLoopbackAccess(permissions).then((reading: LoopbackAccessReading): void => {
    tellLoopbackAsk({ kind: 'read', access: accessForPage(pageHost, reading.state) });
  });
  return Promise.race([read, new Promise<void>((resolve: () => void): void => { setTimeout(resolve, waitMs); })]);
}
