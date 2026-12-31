/** An item a link pointed at that its folder does not hold: said, never silently passed over. */
export function MissingItem({ name }: { name: string | null }): JSX.Element | null {
  if (name === null) return null;
  return (
    <p className="border-b border-border bg-warning/10 px-[16px] py-[8px] text-sm text-foreground" role="status" data-testid="vfs-missing-item">
      &ldquo;{name}&rdquo; is not in this folder any more. It may have been renamed, moved or deleted.
    </p>
  );
}
