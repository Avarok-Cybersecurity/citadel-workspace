/**
 * The room a window's title bar gives what is inside it. A window whose contents have tools of
 * their own puts them in the bar, between the window's name and its controls, so the two bars are
 * one; pressing between the tools still moves the window. A phone's window has no such bar, and
 * its contents draw their tools themselves.
 */
import { createContext, useContext, useEffect, type HTMLAttributes, type ReactNode, type ReactPortal } from 'react';
import { createPortal } from 'react-dom';

export interface TitlebarRoom {
  /** Where the tools are drawn; null until the bar is on the page. */
  readonly slot: HTMLElement | null;
  /** Told that tools are in the bar, and that they went. */
  readonly filled: (on: boolean) => void;
  /** What pressing the bar does. The tools are the window's contents to React, so its bar does not hear them. */
  readonly bar: Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture' | 'onDoubleClick'>;
}

const TitlebarContext: React.Context<TitlebarRoom | null> = createContext<TitlebarRoom | null>(null);
export const TitlebarProvider: React.Provider<TitlebarRoom | null> = TitlebarContext.Provider;

export function TitlebarTools({ className, room: size, children }: { className: string; /** How much room the tools' window has, for their stylesheet. */ room: string; children: ReactNode }): JSX.Element | ReactPortal | null {
  const room: TitlebarRoom | null = useContext(TitlebarContext);
  const filled: TitlebarRoom['filled'] | undefined = room?.filled;
  useEffect((): (() => void) | undefined => { filled?.(true); return (): void => filled?.(false); }, [filled]);
  if (room === null) return <div className={className} data-room={size}>{children}</div>;
  if (room.slot === null) return null;
  // A press or a double click on a tool is the tool's.
  const onTool = (target: EventTarget): boolean => (target as HTMLElement).closest('button, input') !== null;
  return createPortal((
    <div className={className} data-room={size} {...room.bar}
      onPointerDown={(e): void => { if (!onTool(e.target)) room.bar.onPointerDown?.(e); }}
      onDoubleClick={(e): void => { if (!onTool(e.target)) room.bar.onDoubleClick?.(e); }}>
      {children}
    </div>
  ), room.slot);
}
