/**
 * The address the file manager reads its place from and writes it back to. Two things hold one:
 * the page's own address (the router), where the file manager is the page, and a window of a
 * space's desktop, which keeps its own so that browsing in it moves nothing else.
 *
 * The file manager asks for its address here and never for the router's: whoever stands it in a
 * window provides one (WindowAddressProvider), and everywhere else it is the page's.
 */
import { createContext, createElement, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';

export interface FileManagerAddress {
  /** The query the place is read from (`?peer_id=…&path=…`), or the empty string. */
  readonly search: string;
  /** Different for every move: what one opening of a file is told apart from the next by. */
  readonly key: string;
  /** Moves to `href`, a workspace path with its query (lib/file-manager-location.ts builds them). */
  readonly go: (href: string) => void;
}

const WindowAddressContext: React.Context<FileManagerAddress | null> = createContext<FileManagerAddress | null>(null);

/** The query of a workspace href: what a window keeps of it, since a window has no path. */
export function searchOf(href: string): string {
  const at: number = href.indexOf('?');
  return at < 0 ? '' : href.slice(at);
}

/** The file manager's address: its window's when it stands in one, the page's otherwise. */
export function useFileManagerAddress(): FileManagerAddress {
  const windowed: FileManagerAddress | null = useContext(WindowAddressContext);
  const location: ReturnType<typeof useLocation> = useLocation();
  const navigate: NavigateFunction = useNavigate();
  const go: (href: string) => void = useCallback((href: string): void => { void navigate(href); }, [navigate]);
  const page: FileManagerAddress = useMemo((): FileManagerAddress => ({ search: location.search, key: location.key, go }), [location.search, location.key, go]);
  return windowed ?? page;
}

interface WindowAddressProps {
  /** Where the window starts: the query it was left on, or the empty string for the top of the person's own files. */
  initialSearch: string;
  /** Told each query the window moves to, so it can be kept. */
  onMove: (search: string) => void;
  children: ReactNode;
}

/** Gives the file manager below it an address of its own, held here and nowhere in the page's. */
export function WindowAddressProvider({ initialSearch, onMove, children }: WindowAddressProps): JSX.Element {
  const [at, setAt] = useState<{ search: string; moves: number }>({ search: initialSearch, moves: 0 });
  const go: (href: string) => void = useCallback((href: string): void => {
    const search: string = searchOf(href);
    setAt((now: { search: string; moves: number }): { search: string; moves: number } => ({ search, moves: now.moves + 1 }));
    onMove(search);
  }, [onMove]);
  const address: FileManagerAddress = useMemo((): FileManagerAddress => ({ search: at.search, key: `window-${at.moves}`, go }), [at, go]);
  return createElement(WindowAddressContext.Provider, { value: address }, children);
}
