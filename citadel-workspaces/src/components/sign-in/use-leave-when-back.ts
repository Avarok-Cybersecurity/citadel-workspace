/**
 * A sign-in opened by an account's card while its session was still on its way back to the agent
 * (it restarted): once the session is there the form asks for nothing any more, so the cards take
 * its place and the account opens in one tap. Not over what a person typed or a sign-in under way.
 */
import { useEffect, useRef } from 'react';

export function useLeaveWhenBack(isBack: boolean, untouched: boolean, leave: (() => void) | undefined): void {
  const latest: React.MutableRefObject<(() => void) | undefined> = useRef(leave);
  latest.current = leave;
  useEffect((): void => { if (isBack && untouched) latest.current?.(); }, [isBack, untouched]);
}
