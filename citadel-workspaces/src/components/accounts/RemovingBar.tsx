/**
 * A row being removed: an indeterminate red bar, and the words for a screen reader. Motion follows
 * the app's tiers (lib/motion-tier.ts) as the loading bar does (app-loading/AppLoadingStyles.tsx):
 * Full sweeps, Lite breathes across the whole track, and reduced motion is a still red bar.
 */
const REMOVING_CSS: string = `
.removing-track { position: relative; height: 4px; overflow: hidden; border-radius: 9999px; background: hsl(var(--destructive) / 0.2); }
.removing-fill { height: 100%; width: 40%; border-radius: inherit; background: hsl(var(--destructive)); animation: removing-sweep 1.4s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
@keyframes removing-sweep { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
@keyframes removing-breathe { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
.lite-motion .removing-fill { width: 100%; animation-name: removing-breathe; }
.reduce-motion .removing-fill { width: 100%; animation: none; }
@media (prefers-reduced-motion: reduce) { .removing-fill { width: 100%; animation: none; } }
`;

export function RemovingBar({ username }: { username: string }): JSX.Element {
  return (
    <div className="grid gap-1" data-testid="account-removing">
      <style>{REMOVING_CSS}</style>
      <p role="status" className="text-xs text-destructive">Removing…</p>
      <div role="progressbar" aria-label={`Removing ${username}`} className="removing-track">
        <div className="removing-fill" data-testid="account-removing-fill" />
      </div>
    </div>
  );
}
