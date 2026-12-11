/**
 * The account menu's light or dark row: one press, named for what it does. The choice is the one
 * Settings, Appearance shows (next-themes), so there is a single store for it.
 */
import { Moon, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';

export function ThemeToggleMenuItem(): JSX.Element {
  const { resolvedTheme, setTheme } = useTheme();
  const dark: boolean = resolvedTheme !== 'light';
  return (
    <DropdownMenuItem
      className="text-foreground cursor-pointer gap-2 focus:bg-primary-accent/15 focus:text-foreground"
      onSelect={(): void => setTheme(dark ? 'light' : 'dark')}
      data-testid="account-menu-theme"
    >
      {dark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
      {dark ? 'Switch to light' : 'Switch to dark'}
    </DropdownMenuItem>
  );
}
