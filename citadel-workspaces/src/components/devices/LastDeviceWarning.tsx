import { TriangleAlert } from 'lucide-react';

/** Said wherever a person could lose their last device: what that loses, plainly. */
export function LastDeviceWarning({ title, body }: { title: string | null; body: string }): JSX.Element {
  return (
    <div className="flex gap-2 p-3 rounded-lg border border-warning/30 bg-warning/10" data-testid="last-device-warning">
      <TriangleAlert className="h-4 w-4 shrink-0 mt-0.5 text-warning-emphasis" aria-hidden="true" />
      <div className="space-y-1 text-sm text-foreground">
        {title !== null && <p className="font-medium">{title}</p>}
        <p>{body}</p>
      </div>
    </div>
  );
}
