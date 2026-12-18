/**
 * A relay's host name, with the IP addresses the agent resolved it to in a popover. The popover
 * opens on a mouse hover, on keyboard focus and on a tap (a finger has no hover, so a hover-only
 * reveal would be unreachable on a phone), and closes on Escape, on a tap or click outside, and
 * when the mouse leaves a hover-opened one. A click or tap pins it open until the next.
 *
 * The agent resolves the name, not the page: a browser could only ask a third-party
 * DNS-over-HTTPS service, which would learn which relays this device uses.
 */
import { useState, type FocusEvent, type MouseEvent, type PointerEvent } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

type OpenedBy = 'hover' | 'focus' | 'tap';

interface RelayAddressProps {
  host: string;
  /** IPv4 first, then IPv6; null while the agent's lookup is pending or after it failed. */
  ips: readonly string[] | null;
  /** `inline` in a row or the tooltip (a full touch target); `card` on a graph card, whose height is fixed. */
  size: 'inline' | 'card';
}

const keyboardFocus = (el: HTMLElement): boolean => el.matches(':focus-visible');

export function RelayAddress({ host, ips, size }: RelayAddressProps): JSX.Element {
  const [openedBy, setOpenedBy] = useState<OpenedBy | null>(null);
  const openBy = (by: OpenedBy): void => setOpenedBy((now: OpenedBy | null): OpenedBy => now ?? by);
  const closeIf = (by: OpenedBy): void => setOpenedBy((now: OpenedBy | null): OpenedBy | null => (now === by ? null : now));
  return (
    <Popover open={openedBy !== null} onOpenChange={(next: boolean): void => { if (!next) setOpenedBy(null); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="np-relay-address"
          className={cn(
            'nodrag nopan min-w-0 rounded-[4px] text-left font-mono underline decoration-dotted underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            size === 'inline' ? 'tap-target inline-flex items-center break-all' : 'block max-w-full truncate text-[11px] leading-[14px] text-muted-foreground',
          )}
          onPointerEnter={(e: PointerEvent<HTMLButtonElement>): void => { if (e.pointerType === 'mouse') openBy('hover'); }}
          onPointerLeave={(e: PointerEvent<HTMLButtonElement>): void => { if (e.pointerType === 'mouse') closeIf('hover'); }}
          onFocus={(e: FocusEvent<HTMLButtonElement>): void => { if (keyboardFocus(e.currentTarget)) openBy('focus'); }}
          onBlur={(): void => closeIf('focus')}
          onClick={(e: MouseEvent<HTMLButtonElement>): void => {
            // Ours, not the trigger's toggle: a click on a hover-opened popover pins it rather than closing it.
            e.preventDefault();
            // A graph card's own click pins the node's tooltip; this click is the address's alone.
            e.stopPropagation();
            setOpenedBy((now: OpenedBy | null): OpenedBy | null => (now === 'tap' ? null : 'tap'));
          }}
        >
          {host}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        collisionPadding={8}
        data-testid="np-relay-ips"
        // Focus never moves into it, so there is none to give back: returning it to the name would
        // count as keyboard focus and open the popover again the moment the mouse left.
        onOpenAutoFocus={(e: Event): void => e.preventDefault()}
        onCloseAutoFocus={(e: Event): void => e.preventDefault()}
        className="w-auto max-w-[min(18rem,calc(100vw-2rem))] bg-card p-[10px] text-[12px] text-foreground"
      >
        <p className="mb-[2px] text-muted-foreground">IP address{ips !== null && ips.length > 1 ? 'es' : ''}</p>
        {ips === null || ips.length === 0 ? (
          <p data-testid="np-relay-ips-unresolved">Address not resolved</p>
        ) : (
          <ul className="font-mono">{ips.map((ip: string) => <li key={ip} className="break-all">{ip}</li>)}</ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
