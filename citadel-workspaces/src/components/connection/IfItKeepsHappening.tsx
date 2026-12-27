/** Where to turn when nothing said above helps: Citadel's own reporter (lib/bug-report/request.ts). */
export function IfItKeepsHappening({ onReport }: { onReport: (opener: HTMLElement) => void }): JSX.Element {
  return (
    <>
      If this keeps happening,{' '}
      <button
        type="button"
        className="inline-flex min-h-[24px] items-center font-medium text-primary-accent underline underline-offset-2 max-sm:min-h-[44px]"
        onClick={(event: React.MouseEvent<HTMLButtonElement>): void => onReport(event.currentTarget)}
        data-testid="agent-refused-report"
      >
        contact support
      </button>
      .
    </>
  );
}
