/**
 * Decides, for the signed-in account, whether the new-features modal is shown, and shows it.
 *
 * In order: it waits for the first-run steps before it (use-first-run-ready.ts); reads which
 * announcements this account has not been shown (shown-store.ts), so an account that has seen them
 * all asks its agent nothing; mounts each unshown feature's Source to learn whether it is due; and,
 * in one window on screen, claims the due ones before drawing them, so no window, reload or second
 * tab shows one twice. featuresStep says where it stands, and the notifications question waits for
 * it. Every failure ends with nothing shown and the step clear, said in the console.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Slide, SlideshowExit } from '@/components/slideshow/slide';
import { useFirstRunReady } from '@/components/first-run/use-first-run-ready';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { featuresStep } from '@/lib/first-run-steps';
import { announceStep, type AnnounceStep, type FeatureDue } from '@/lib/new-features/announce';
import { claimShowing, unshown, type FeatureAccount } from '@/lib/new-features/shown-store';
import { useOneWindow } from '@/lib/one-window';
import { tenantOf } from '@/lib/sign-in/factors';
import type { TabIdentity } from '@/lib/tab-identity';
import type { FeatureAnnouncement, FeatureContext, FeatureReport } from './feature';
import { NewFeaturesModal } from './NewFeaturesModal';

export interface NewFeaturesHostProps {
  features: readonly FeatureAnnouncement[];
  context: FeatureContext;
  now: () => number;
}

type Reports = ReadonlyMap<string, FeatureReport>;

const accountOf = (me: TabIdentity): FeatureAccount | null =>
  me.cid !== undefined && me.serverAddress ? { tenant: tenantOf(me.serverAddress), cid: me.cid } : null;

const giveWay = (why: string, error?: unknown): void => {
  if (error !== undefined) console.error(`[new-features] ${why}; nothing is announced`, error);
  featuresStep.set('clear');
};

/** Each feature's Source, nested, so every one runs its own hooks; their reports reach `children`. */
function Collect({ features, context, reports, children }: { features: readonly FeatureAnnouncement[]; context: FeatureContext; reports: Reports; children: (reports: Reports) => JSX.Element }): JSX.Element {
  if (features.length === 0) return children(reports);
  const [first, ...rest] = features;
  return (
    <first.Source context={context}>
      {(report: FeatureReport): JSX.Element => (
        <Collect features={rest} context={context} reports={new Map(reports).set(first.id, report)}>{children}</Collect>
      )}
    </first.Source>
  );
}

function Announce({ account, order, reports, now }: { account: FeatureAccount; order: readonly string[]; reports: Reports; now: () => number }): JSX.Element | null {
  const dues: Map<string, FeatureDue> = new Map([...reports].map(([id, r]: [string, FeatureReport]): [string, FeatureDue] => [id, r.due]));
  const step: AnnounceStep = announceStep(order, dues);
  const here: boolean = useOneWindow('citadel-new-features', step.show === 'slides');
  const [shown, setShown] = useState<readonly string[] | null>(null);
  const [open, setOpen] = useState<boolean>(false);
  const claiming: MutableRefObject<boolean> = useRef<boolean>(false);
  const mounted: MutableRefObject<boolean> = useRef<boolean>(true);
  useEffect((): (() => void) => { mounted.current = true; return (): void => { mounted.current = false; }; }, []);

  useEffect((): void => { if (step.show === 'nothing') giveWay('nothing is due'); }, [step.show]);
  useEffect((): void => {
    if (!here || step.show !== 'slides' || claiming.current) return;
    // Not cancelled when the window goes to the back: a claim that landed must be drawn.
    claiming.current = true;
    claimShowing(account, step.ids, now()).then((taken: string[]): void => {
      if (!mounted.current) return;
      setShown(taken);
      if (taken.length === 0) giveWay('another window showed them');
      else { setOpen(true); featuresStep.set('showing'); }
    }, (error: unknown): void => giveWay('the shown record could not be written', error));
  }, [here, step, account, now]);

  if (shown === null || shown.length === 0) return null;
  const slides: Slide[] = shown.flatMap((id: string): Slide[] => {
    const report: FeatureReport | undefined = reports.get(id);
    return report?.due === 'due' ? [report.slide] : [];
  });
  const close = (_exit: SlideshowExit): void => { setOpen(false); featuresStep.set('clear'); };
  return <NewFeaturesModal open={open} slides={slides} onClose={close} />;
}

export function NewFeaturesHost({ features, context, now }: NewFeaturesHostProps): JSX.Element | null {
  const ready: boolean = useFirstRunReady();
  const me: TabIdentity | null = useTabIdentity();
  const account: FeatureAccount | null = me === null ? null : accountOf(me);
  const tenant: string | null = account?.tenant ?? null;
  const cid: bigint | null = account?.cid ?? null;
  const [pending, setPending] = useState<readonly string[] | null>(null);

  useEffect((): (() => void) | undefined => {
    if (!ready || me === null) return undefined;
    if (tenant === null || cid === null) { giveWay('this tab has no account to remember them for', new Error('no tenant or CID')); return undefined; }
    let live: boolean = true;
    unshown({ tenant, cid }, features.map((f: FeatureAnnouncement): string => f.id)).then((ids: string[]): void => {
      if (!live) return;
      setPending(ids);
      if (ids.length === 0) giveWay('every announcement was shown before');
    }, (error: unknown): void => { if (live) giveWay('the shown record could not be read', error); });
    return (): void => { live = false; };
  }, [ready, me, tenant, cid, features]);

  if (account === null || pending === null || pending.length === 0) return null;
  return (
    <Collect features={features.filter((f: FeatureAnnouncement): boolean => pending.includes(f.id))} context={context} reports={new Map()}>
      {(reports: Reports): JSX.Element => <Announce account={account} order={pending} reports={reports} now={now} />}
    </Collect>
  );
}
