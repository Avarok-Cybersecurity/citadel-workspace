/**
 * /operator: the owner's operator dashboard (docs/plans/operator-dashboard/PLAN.md). The owner's
 * agent signs each read with the operator key; this page never holds it, and everyone else sees
 * only "Not available".
 */
import { PageBackLink } from '@/components/navigation/PageBackLink';
import { SignedOutPage } from '@/components/first-screen/SignedOutPage';
import { OperatorDashboard } from '@/components/operator/OperatorDashboard';
import { askOperator } from '@/lib/operator/operator-wire';

const now = (): number => Date.now();

export default function Operator(): JSX.Element {
  return (
    <SignedOutPage logoIsLink={false} aside={<PageBackLink label="Back" fallback="/" />}>
      <main className="mx-auto w-full max-w-5xl py-6">
        <h1 className="mb-4 text-2xl font-semibold">Operator</h1>
        <OperatorDashboard ask={askOperator} nowMs={now} />
      </main>
    </SignedOutPage>
  );
}
