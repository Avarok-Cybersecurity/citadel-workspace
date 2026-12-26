/**
 * /operator: the owner's operator dashboard (docs/plans/operator-dashboard/PLAN.md). The owner's
 * agent signs each read with the operator key; this page never holds it, and everyone else sees
 * only "Not available".
 */
import { PageBackLink } from '@/components/navigation/PageBackLink';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { OperatorDashboard } from '@/components/operator/OperatorDashboard';
import { askOperator } from '@/lib/operator/operator-wire';

const now = (): number => Date.now();

export default function Operator(): JSX.Element {
  return (
    // Room for what is fixed at the top of a page with no app header: banner, strip and pill (--page-top-room).
    <main className="min-h-dvh bg-background pt-[var(--page-top-room)] text-foreground">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:py-10">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <PageBackLink label="Back to Citadel" fallback="/" />
          <CitadelLogo variant="horizontal" height={30} />
        </header>
        <h1 className="mb-4 text-2xl font-semibold">Operator</h1>
        <OperatorDashboard ask={askOperator} nowMs={now} />
      </div>
    </main>
  );
}
