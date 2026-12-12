/**
 * A space's page as it is read: the column in the middle of the sheet (styles/page-text.css) with the
 * document in it. `name` is what the space's bar above says; a title that only repeats it is marked,
 * so a phone, where the two stand right on top of each other, draws the name once.
 */
import { createContext, useContext, type ReactNode } from 'react';
import '@/styles/page-text.css';

const BarNameContext: React.Context<string | null> = createContext<string | null>(null);

interface PageTextProps {
  /** The space's name as its bar shows it. */
  readonly name: string;
  readonly children: ReactNode;
}

export function PageText({ name, children }: PageTextProps): JSX.Element {
  return (
    <BarNameContext.Provider value={name}>
      {/* dark:prose-invert, not prose-invert: the modifier inverts Typography's colours FOR a dark
          background, and on every theme it drew headings light-on-light. */}
      <div className="page-column page-text prose dark:prose-invert" data-testid="page-text">{children}</div>
    </BarNameContext.Provider>
  );
}

/** A document's own title: `#`, one level down because the bar holds the page's h1. */
export function PageTitle({ children }: { children?: ReactNode }): JSX.Element {
  const barName: string | null = useContext(BarNameContext);
  const repeats: boolean = typeof children === 'string' && barName !== null && children.trim() === barName.trim();
  return <h2 className="page-h1" data-repeats-bar={repeats ? '' : undefined}>{children}</h2>;
}
