/**
 * Zoom in, zoom out and fit: a column at the canvas's bottom left on a wide screen, a row at the
 * bottom right on a phone, where each is a 44px target (px, because the root font is 14px).
 */
import { Maximize, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface GraphControlsProps {
  phone: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}

export function GraphControls({ phone, onZoomIn, onZoomOut, onFit }: GraphControlsProps): JSX.Element {
  const buttons: readonly [string, LucideIcon, () => void, string][] = [
    ['Zoom in', ZoomIn, onZoomIn, 'np-zoom-in'], ['Zoom out', ZoomOut, onZoomOut, 'np-zoom-out'], ['Fit to view', Maximize, onFit, 'np-fit'],
  ];
  return (
    <div className={cn('absolute bottom-[12px] z-[4] flex overflow-hidden rounded-[10px] border border-border bg-card shadow-sm',
      phone ? 'right-[10px] flex-row divide-x divide-border' : 'left-[12px] flex-col divide-y divide-border')}>
      {buttons.map(([label, Icon, act, testId]) => (
        <button key={label} type="button" aria-label={label} title={label} onClick={act} data-testid={testId}
          className={cn('grid place-items-center text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            phone ? 'h-[44px] w-[44px]' : 'h-[34px] w-[34px]')}>
          <Icon className="h-[16px] w-[16px]" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
