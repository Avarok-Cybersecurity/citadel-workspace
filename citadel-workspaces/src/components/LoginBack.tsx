import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * The sign-in's way back, before its title (SignInTitle), where there is somewhere to go back to:
 * the account cards, when "Use another account" opened the form in their place.
 */
export function LoginBack({ onCancel }: { onCancel: () => void }): JSX.Element {
  return (
    <Button
      onClick={onCancel}
      variant="ghost"
      size="icon"
      aria-label="Back"
      className="-ml-[10px] h-[44px] w-[44px] shrink-0 rounded-[10px] text-muted-foreground hover:bg-primary-accent/15 hover:text-foreground max-md:-mt-[8px] md:-mt-[8px]"
    >
      <ChevronLeft className="h-[16px] w-[16px]" aria-hidden="true" />
    </Button>
  );
}
