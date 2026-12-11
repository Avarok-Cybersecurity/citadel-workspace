import { ChevronLeft } from 'lucide-react';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { Button } from '@/components/ui/button';
import { CardHeader } from '@/components/ui/card';

/** The sign-in form's way back, its title, and why it opened when there is something to explain. Moved from Login.tsx. */
export function LoginHeader({ notice, onCancel }: { notice: string | undefined; onCancel: () => void }): JSX.Element {
  return (
    <CardHeader className="pb-4">
      <div className="flex items-center gap-3">
        <Button
          onClick={onCancel}
          variant="ghost"
          size="icon"
          aria-label="Back"
          className="h-[44px] w-[44px] shrink-0 text-muted-foreground hover:text-foreground hover:bg-primary-accent/15 rounded-lg"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <div>
          <CitadelLogo variant="mark" height={30} className="mb-3" />
          <h2 className="text-xl font-bold text-foreground">Sign in</h2>
          <p className="text-sm text-muted-foreground mt-0.5" data-testid={notice === undefined ? undefined : 'login-notice'}>
            {notice ?? 'Enter your username and password for the workspace.'}
          </p>
        </div>
      </div>
    </CardHeader>
  );
}
