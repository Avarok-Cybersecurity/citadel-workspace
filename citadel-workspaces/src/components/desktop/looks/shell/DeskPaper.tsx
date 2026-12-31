/** What a person put behind their desktop, over the look's own ground: one of the drawn backgrounds (ground.css), or their picture. Nothing where they chose neither. */
import type { DeskBackground } from '@/lib/desktop/window-types';
import './ground.css';

export function DeskPaper({ background, picture }: { background: DeskBackground | null; picture: string | null }): JSX.Element | null {
  if (background === null) return null;
  const image: React.CSSProperties | undefined = background.id === 'picture' && picture !== null ? { backgroundImage: `url("${picture}")` } : undefined;
  return <div aria-hidden="true" className="desk-paper" data-background={background.id} data-calm={background.calm} data-testid="desk-paper" style={image} />;
}
