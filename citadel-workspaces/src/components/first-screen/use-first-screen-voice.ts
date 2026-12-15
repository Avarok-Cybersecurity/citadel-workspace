/**
 * Tells the page's other voices about the agent what the first screen's card is saying
 * (lib/first-screen/card-voice.ts): the pill stays hidden while the card speaks, and the connection
 * dialog waits while the card waits. When the card's wait runs out it asks for that dialog, once:
 * after the agent grace with no agent the dialog is due whether or not a connection has failed yet.
 */
import { useEffect } from 'react';
import { firstScreenVoice, type FirstScreenVoice } from '@/lib/first-screen/card-voice';
import { askWhyTheAgentIsUnreachable } from '@/lib/agent-attention';
import type { FirstScreenLayout } from './first-screen-settle';
import type { CardWait } from './first-screen-wait';

export function firstScreenVoiceOf(layout: FirstScreenLayout, wait: CardWait): FirstScreenVoice {
  if (layout !== 'pending') return 'none';
  return wait === 'unreachable' ? 'down' : 'waiting';
}

export function useFirstScreenVoice(layout: FirstScreenLayout, wait: CardWait): void {
  const voice: FirstScreenVoice = firstScreenVoiceOf(layout, wait);
  useEffect((): void => {
    firstScreenVoice.set(voice);
    if (voice === 'down') askWhyTheAgentIsUnreachable();
  }, [voice]);
  useEffect((): (() => void) => (): void => firstScreenVoice.set('none'), []);
}
