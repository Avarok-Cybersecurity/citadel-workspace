/** The page while the app reloads it (lib/page-reload.ts) and what it was showing is gone. */
import type { PageReload } from '@/lib/page-reload';
import { CARD_WIDTH } from './ScreenCard';
import { SignedOutCardPage } from './SignedOutPage';
import { Waiting, type WaitingProps } from './Waiting';

export const RELOADING: Readonly<Record<PageReload['into'], WaitingProps>> = {
  'newer-build': { title: 'Loading a newer version', body: 'This page opens by itself when the newer version of Citadel is ready.' },
  'same-page': { title: 'Reloading Citadel', body: 'This page comes back by itself in a moment.' },
};

export function ReloadingPage({ into }: Pick<PageReload, 'into'>): JSX.Element {
  return (
    <SignedOutCardPage label="Page" width={CARD_WIDTH} logoIsLink={false} aside={null}>
      <div aria-live="polite" aria-busy="true"><Waiting {...RELOADING[into]} /></div>
    </SignedOutCardPage>
  );
}
