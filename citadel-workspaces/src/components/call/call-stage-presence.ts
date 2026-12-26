/**
 * Whether a call's own surface is currently on screen.
 *
 * `CallStage` mounts only inside the conversation the call belongs to, so the
 * app cannot otherwise tell "the user is looking at their call" from "the user
 * is in a call and has navigated somewhere else". That distinction is what
 * decides whether to show the ongoing-call bar.
 *
 * A counter rather than a boolean: the stage can briefly mount twice while a
 * route transition swaps layouts, and a boolean would flip to false on the
 * unmount of the old one.
 */
import { useSyncExternalStore } from 'react';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { notifyEach } from '@/lib/notify-listeners';

let mounted: number = 0;
const listeners: Set<() => void> = new Set<() => void>();

function emit(): void {
  notifyEach(listeners, 'call-stage-presence');
}

/** The browser holds the call's sound back until the page is touched (after-refused-play.ts). The stage says so itself. */
export const soundAwaitsTap: ValueStore<boolean> = createValueStore<boolean>('call-sound-awaits-tap', false);

export function registerCallStage(): () => void {
  mounted += 1;
  emit();
  return () => {
    mounted = Math.max(0, mounted - 1);
    emit();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const isCallStageMounted: () => boolean = () => mounted > 0;

export function useCallStageVisible(): boolean {
  // Server snapshot is `false`: with no DOM there is no stage on screen.
  return useSyncExternalStore(subscribe, isCallStageMounted, () => false);
}

/**
 * Direct chats on screen, by peer. A call ringing from someone whose conversation is open rings in
 * that conversation's header, and the app-wide card stands down so one call is not offered twice.
 */
const viewedPeers: Map<bigint, number> = new Map<bigint, number>();
const viewedListeners: Set<() => void> = new Set<() => void>();
let viewedVersion: number = 0;

export function registerViewedPeerChat(peerCid: bigint): () => void {
  viewedPeers.set(peerCid, (viewedPeers.get(peerCid) ?? 0) + 1);
  viewedVersion += 1;
  notifyEach(viewedListeners, 'viewed-peer-chat');
  return () => {
    const left: number = (viewedPeers.get(peerCid) ?? 1) - 1;
    if (left <= 0) viewedPeers.delete(peerCid);
    else viewedPeers.set(peerCid, left);
    viewedVersion += 1;
    notifyEach(viewedListeners, 'viewed-peer-chat');
  };
}

export function isPeerChatViewed(peerCid: bigint): boolean {
  return viewedPeers.has(peerCid);
}

export function usePeerChatViewed(peerCid: bigint | null): boolean {
  useSyncExternalStore(
    (listener: () => void): (() => void) => { viewedListeners.add(listener); return (): void => { viewedListeners.delete(listener); }; },
    () => viewedVersion,
    () => 0,
  );
  return peerCid !== null && isPeerChatViewed(peerCid);
}

/**
 * Whether the signed-in shell is hosting the navigated-away call strip. Pages outside the shell
 * (the agent and device pages) have no content column, so the app-level strip covers them.
 */
export const shellHostsCallStrip: ValueStore<number> = createValueStore<number>('call-strip-shell-hosts', 0);
