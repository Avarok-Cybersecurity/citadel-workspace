/**
 * The way in to /operator, shown only on a device whose agent holds the operator key (its Probe
 * answers 200). Everywhere else it renders nothing, so the page is not advertised.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ROUTE_PATHS from '@/app-route-paths.json';
import type { OperatorAsk, OperatorOutcome } from '@/lib/operator/operator-port';
import { probeAdmits } from '@/lib/operator/operator-state';

export function OperatorLink({ ask }: { ask: OperatorAsk }): JSX.Element | null {
  const [shown, setShown] = useState<boolean>(false);
  useEffect(() => {
    let live: boolean = true;
    ask('Probe').then(
      (outcome: OperatorOutcome): void => { if (live) setShown(probeAdmits(outcome)); },
      (): void => { if (live) setShown(false); },
    );
    return (): void => { live = false; };
  }, [ask]);
  if (!shown) return null;
  return (
    <Link to={ROUTE_PATHS.operator} className="text-sm font-medium text-primary underline-offset-4 hover:underline" data-testid="operator-link">
      Operator dashboard
    </Link>
  );
}
