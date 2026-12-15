/**
 * The press on "Allow access to Citadel Agent", in the card or the pill: say the page now waits on
 * Chrome, then dial the installed agent, whose dial is what makes Chrome ask. A dial that answers
 * is itself the grant (lib/loopback-ask/loopback-ask.ts). The dial loads on the press: it reaches
 * the page's socket (ask-the-installed-agent.ts).
 */
import { tellLoopbackAsk } from '@/lib/loopback-ask/loopback-ask';
import type { LoopbackProbe } from '@/lib/mobile-onboarding/transport-choice';

export function pressAllowAccess(): void {
  tellLoopbackAsk({ kind: 'press' });
  void import('./ask-the-installed-agent')
    .then((m: typeof import('./ask-the-installed-agent')): Promise<LoopbackProbe> => m.askTheInstalledAgent())
    .then((result: LoopbackProbe): void => tellLoopbackAsk({ kind: 'dial', answered: result === 'answers' }))
    .catch((e: unknown): void => console.error('Dialling the installed agent failed', e));
}
