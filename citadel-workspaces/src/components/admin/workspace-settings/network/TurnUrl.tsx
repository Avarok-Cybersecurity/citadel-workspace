/** A TURN URL that wraps before its port and its query rather than inside a word. */
import { Fragment } from 'react';

export function TurnUrl({ url }: { url: string }): JSX.Element {
  return <>{url.split(/(?=[:?])/).map((part: string, i: number): JSX.Element => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}</>;
}
