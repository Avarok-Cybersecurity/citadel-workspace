/**
 * A control that draws attention quietly until it has been noticed, then settles for good.
 *
 * It wears `mutatedState` until `detectionEvent` happens once, then `defaultState` from then on.
 * "Noticed" is remembered per device in the async store, under a key derived from the id, so a
 * reload does not bring the attention look back. Keyboard focus counts as hover. For hover and
 * focus the look changes when the pointer or focus leaves, so the hover colour is seen at least
 * once; a click settles at once.
 */
import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '@/lib/utils';

export type HotDetectionEvent = 'hover' | 'focus' | 'click';

/** The device's async key-value storage (IndexedDB in the browser). */
export interface SettledStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

/** The attention look: green text, darker green on hover or keyboard focus. Theme tokens only. */
export const HOT_ATTENTION: string =
  'text-success-emphasis hover:text-success-emphasis-hover focus-visible:text-success-emphasis-hover';

export function hotButtonSettledKey(id: string): string {
  return `hot-button:${id}:settled`;
}

/** 'unknown' until the store answers: render calm, so a settled button never flashes hot. */
type Heat = 'unknown' | 'hot' | 'settling' | 'settled';

export interface HotButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  id: string;
  defaultState: string;
  mutatedState: string;
  detectionEvent: HotDetectionEvent;
  store: SettledStore;
  asChild: boolean;
}

export const HotButton: React.ForwardRefExoticComponent<HotButtonProps & React.RefAttributes<HTMLButtonElement>> = React.forwardRef<HTMLButtonElement, HotButtonProps>(function HotButton(
  { id, defaultState, mutatedState, detectionEvent, store, asChild, className, ...rest }: HotButtonProps,
  ref: React.ForwardedRef<HTMLButtonElement>,
): JSX.Element {
  const key: string = hotButtonSettledKey(id);
  const [heat, setHeat] = React.useState<Heat>('unknown');
  React.useEffect(() => {
    let live: boolean = true;
    store.get(key).then(
      (v: unknown): void => { if (live) setHeat(v === true ? 'settled' : 'hot'); },
      (e: unknown): void => { console.error(`Could not read whether ${id} was noticed`, e); if (live) setHeat('hot'); },
    );
    return (): void => { live = false; };
  }, [store, key, id]);

  const notice = (settleNow: boolean): void => {
    if (heat !== 'hot') return;
    setHeat(settleNow ? 'settled' : 'settling');
    store.put(key, true).catch((e: unknown): void => console.error(`Could not remember that ${id} was noticed`, e));
  };
  const finish = (): void => setHeat((h: Heat): Heat => (h === 'settling' ? 'settled' : h));
  const watchesHover: boolean = detectionEvent === 'hover';
  const watchesFocus: boolean = detectionEvent === 'hover' || detectionEvent === 'focus';

  const Comp: React.ElementType = asChild ? Slot : 'button';
  return (
    <Comp
      ref={ref}
      id={id}
      data-hot={heat === 'hot' || heat === 'settling' ? 'true' : 'false'}
      className={cn(className, heat === 'hot' || heat === 'settling' ? mutatedState : defaultState)}
      {...rest}
      onPointerEnter={(e: React.PointerEvent<HTMLButtonElement>): void => { rest.onPointerEnter?.(e); if (watchesHover) notice(false); }}
      onPointerLeave={(e: React.PointerEvent<HTMLButtonElement>): void => { rest.onPointerLeave?.(e); if (watchesHover) finish(); }}
      onFocus={(e: React.FocusEvent<HTMLButtonElement>): void => { rest.onFocus?.(e); if (watchesFocus) notice(false); }}
      onBlur={(e: React.FocusEvent<HTMLButtonElement>): void => { rest.onBlur?.(e); if (watchesFocus) finish(); }}
      onClick={(e: React.MouseEvent<HTMLButtonElement>): void => { rest.onClick?.(e); if (detectionEvent === 'click') notice(true); }}
    />
  );
});
