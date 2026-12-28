/** A row's name: a button to its details where it is on the map, plain words where it is not. */
export function RowName({ name, onOpen }: { name: string; onOpen: (() => void) | null }): JSX.Element {
  if (onOpen === null) return <b className="block text-[13.5px] font-semibold text-foreground">{name}</b>;
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" title="Live figures and connections" data-testid="network-row-open"
      className="tap-target -ml-[4px] flex max-w-full items-center rounded-[6px] px-[4px] text-left text-[13.5px] font-semibold text-foreground underline decoration-dotted underline-offset-2 hover:text-primary-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="break-words">{name}</span>
    </button>
  );
}
