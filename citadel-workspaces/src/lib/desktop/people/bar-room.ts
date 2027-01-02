/**
 * How many of the people in a window its bar shows, from its width alone. The window's own controls
 * never give way, and the people never vanish while somebody is here: that there is somebody is
 * worth more than the end of a name or a tool's room. In a bar that holds a name only the name
 * shortens first; one an app has put tools in is short of room sooner.
 */
/** The faces at most; whoever is left is a number beside them. */
export const MOST_FACES: number = 3;
/** The widths a bar shows all three from, and one from; under both, the number alone. */
const FROM: Readonly<Record<'name' | 'tools', { readonly three: number; readonly one: number }>> = {
  name: { three: 320, one: 240 },
  tools: { three: 721, one: 400 },
};

export interface BarAsked { readonly widthPx: number; /** What is in the window puts tools of its own in its bar. */ readonly tools: boolean; readonly people: number }
export interface BarRoom { readonly faces: number; /** The people who are not a face: "+9" beside faces, "3" alone. */ readonly rest: number }

/** A bar whose owner has said how many faces it has room for. */
export const mostFaces = (most: number) => (people: number): BarRoom => ({ faces: Math.min(people, most), rest: Math.max(0, people - most) });

export function barRoom({ widthPx, tools, people }: BarAsked): BarRoom {
  const { three, one } = FROM[tools ? 'tools' : 'name'];
  const most: number = widthPx >= three ? MOST_FACES : widthPx >= one ? 1 : 0;
  const faces: number = Math.min(people, most);
  return { faces, rest: people - faces };
}
