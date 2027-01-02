/**
 * While an app knows nothing yet: the shapes of the cards that will come, in the "landscape"
 * skin. It says only that it is loading, never that there is nothing.
 */
import type { CSSProperties } from 'react';
import type { ConversationLayout } from '@/lib/citadel-apps/sdk/generated/ConversationLayout';

const bone = (width: number | string, height: number): JSX.Element => <span className="al-bone" style={{ width, height } as CSSProperties} />;

const Lines = ({ n }: { n: number }): JSX.Element => <div className="al-stack" style={{ gap: 12 }}>{Array.from({ length: n }, (_, i: number): JSX.Element => <div key={i} className="al-row">{bone(36, 36)}{bone(i % 2 === 0 ? '55%' : '40%', 14)}</div>)}</div>;

function Note({ width }: { width: string }): JSX.Element {
  return <div className="al-note">{bone(40, 40)}<div className="al-stack" style={{ gap: 8 }}>{bone('45%', 14)}{bone(width, 44)}</div></div>;
}

export function LookSkeleton({ layout }: { layout: ConversationLayout }): JSX.Element {
  return (
    <div aria-busy="true" data-testid="app-look-loading">
      <p className="al-sr" role="status">Loading</p>
      {layout === 'tiles' ? (
        <div className="al-tiles" aria-hidden="true">
          {[0, 1, 2].map((i: number): JSX.Element => <div key={i} className="al-tile al-glass">{bone(90, 14)}<div className="shot">{bone(124, 124)}</div>{bone('60%', 22)}{bone('80%', 14)}{bone('100%', 54)}</div>)}
        </div>
      ) : (
        <div className="al-cols" aria-hidden="true">
          <div className="al-glass al-parties"><Lines n={4} /></div>
          <div className="al-glass al-pad"><Note width="70%" /><Note width="55%" /><Note width="62%" /></div>
          <div className="al-stack"><div className="al-glass al-pad al-stack" style={{ gap: 12 }}>{bone('40%', 18)}{bone('90%', 14)}{bone('70%', 14)}</div><div className="al-glass al-pad al-stack" style={{ gap: 12 }}>{bone('50%', 18)}{bone('85%', 14)}</div></div>
        </div>
      )}
    </div>
  );
}
