/**
 * The dead-end scanner (scripts/lib/recovery-sinks.mjs) counts a `role="alert"` that holds no
 * control, and not one that holds a button someone can press: that alert offers its way out in
 * place. A button with no `onClick`, or one beside the alert rather than in it, is no way out.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- an untyped .mjs gate module
import { sinksOf } from '../lib/recovery-sinks.mjs';

const raw = (tsx: string): Record<string, number> => (sinksOf('screen.tsx', tsx) as { raw: Record<string, number> }).raw;

describe('an alert in the dead-end scan', () => {
  it('with a pressable button inside it, however deep, is not a dead end', () => {
    expect(raw('const a = <section role="alert"><p>It stopped.</p><div>{ok && <Button onClick={reload}>Reload app</Button>}</div></section>;')).toEqual({});
    expect(raw('const a = <div role="alert"><button type="button" onClick={retry}>Try again</button></div>;')).toEqual({});
  });

  it('control: with no control, a button that does nothing, or a button beside it, is one', () => {
    expect(raw('const a = <p role="alert">It stopped.</p>;')).toEqual({ 'role-alert': 1 });
    expect(raw('const a = <div role="alert"><Button disabled>Reload</Button></div>;')).toEqual({ 'role-alert': 1 });
    expect(raw('const a = <><p role="alert">It stopped.</p><Button onClick={reload}>Reload</Button></>;')).toEqual({ 'role-alert': 1 });
  });
});
