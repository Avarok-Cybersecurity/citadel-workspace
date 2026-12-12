/**
 * Who has seen a message, by name: one list, for a seen-by row's details and your own message's
 * receipt (MessageStatusDetails), so both read the same.
 */
export function SeenByNames({ names }: { names: readonly string[] }): JSX.Element {
  return (
    <ul className="text-foreground" aria-label="Seen by" data-testid="message-seen-by">
      {names.map((name: string, i: number): JSX.Element => <li key={`${i}:${name}`} className="truncate">{name}</li>)}
    </ul>
  );
}
