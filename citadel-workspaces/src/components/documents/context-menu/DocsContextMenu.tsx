/**
 * The document's one context menu: whatever sections menu-items.ts gives for where it opened,
 * at a point the caller chose (the pointer, a long press, or the caret for Shift+F10 and the menu
 * key), kept inside the viewport and scrolling if it is taller. Rows are 44 px; an item that
 * cannot act shows why under its name and, chosen anyway, says so rather than doing nothing.
 * Closing it hands focus back to the document.
 */
import { Fragment, type KeyboardEvent } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { shortcutLabel } from '../ribbon/RibbonButton';
import type { RibbonEnvironment } from '../ribbon/ribbon-environment';
import type { MenuItem, MenuSection } from './menu-items';

/** Where the menu opens, client px. */
export interface MenuPoint {
  readonly x: number;
  readonly y: number;
}

export interface DocsContextMenuProps {
  /** Null while closed. */
  readonly at: MenuPoint | null;
  readonly sections: readonly MenuSection[];
  readonly environment: RibbonEnvironment;
  readonly onChoose: (item: MenuItem) => void;
  /** It is closing (Escape, a press outside, an item chosen): the place to hand focus on. */
  readonly onClose: () => void;
}

export function DocsContextMenu({ at, sections, environment, onChoose, onClose }: DocsContextMenuProps): JSX.Element {
  return (
    <DropdownMenu open={at !== null} onOpenChange={(open: boolean): void => { if (!open) onClose(); }}
      // Not modal: a modal menu holds focus while it animates out, so focus handed back on close
      // was pulled into the closing menu and lost with it, and keys pressed meanwhile went nowhere.
      modal={false}>
      <DropdownMenuTrigger asChild>
        {/* The point it opens from: nothing to see or press. */}
        <span aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed h-0 w-0" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" sideOffset={2} collisionPadding={8} data-testid="docs-context-menu"
        // Radix names the menu by its trigger, which here is a bare point: the menu names itself.
        aria-label="Document actions" aria-labelledby={undefined}
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-[min(20rem,calc(100vw-16px))] overflow-y-auto"
        // Focusable itself, so a menu taller than the space it has can be scrolled by keyboard too.
        tabIndex={0}
        // Radix answers Escape only from the render after the one that opened the menu; a key that
        // comes before it, on a busy computer, was dropped and the menu stayed.
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>): void => { if (e.key === 'Escape') onClose(); }}
        onCloseAutoFocus={(e: Event): void => e.preventDefault()}>
        {sections.map((section: MenuSection, s: number) => (
          <Fragment key={section.id}>
            {s > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="px-3 pb-0 pt-1 text-[12px] font-medium text-muted-foreground">{section.label}</DropdownMenuLabel>
            {section.items.map((item: MenuItem) => {
              const Icon: MenuItem['icon'] = item.icon;
              const reasonId: string = `docs-menu-${item.id}-why`;
              return (
                <DropdownMenuItem key={item.id} data-testid={`docs-menu-${item.id}`}
                  aria-disabled={item.unavailable !== null ? 'true' : undefined}
                  aria-describedby={item.unavailable !== null ? reasonId : undefined}
                  className="min-h-[44px] gap-3 aria-disabled:text-muted-foreground"
                  onSelect={(): void => onChoose(item)}>
                  <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span>{item.label}</span>
                    {item.unavailable !== null && <span id={reasonId} className="text-[12px] leading-tight">{item.unavailable}</span>}
                  </span>
                  {item.shortcut !== null && <span className="shrink-0 text-[12px] text-muted-foreground">{shortcutLabel(item.shortcut, environment)}</span>}
                </DropdownMenuItem>
              );
            })}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
