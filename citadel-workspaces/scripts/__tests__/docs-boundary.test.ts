/**
 * The Docs boundary ratchet fails both ways. The negative controls come first: an added import
 * into Docs is a new crossing, and a crossing whose baseline entry was removed is one too.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain ESM script with no declarations
import { compareToBaseline, crossings, specifiers } from '../docs-boundary-core.mjs';

const TREE: Record<string, string> = {
  'src/components/p2p/P2PChat.tsx': "import { openChatDocument } from '@/components/documents/chat-replica';\nimport type { Clock } from '@/lib/host-ports/clock';",
  'src/lib/cdoc/chat/chat-sync.ts': "import type { Clock } from '@/lib/host-ports/clock';\nimport { x } from '../collab/ports';",
  'src/lib/chat/peer.ts': "import { y } from './local';",
};
const BASELINE: Record<string, string[]> = { 'src/components/p2p/P2PChat.tsx': ['src/components/documents/chat-replica'] };

describe('imports into Citadel Docs against the baseline', () => {
  it('an import into Docs added outside it is a new crossing', () => {
    const grown: Record<string, string> = { ...TREE, 'src/lib/chat/peer.ts': `${TREE['src/lib/chat/peer.ts']}\nimport type { ChatPeer } from '../cdoc/chat/chat-app-ports';` };
    expect(compareToBaseline(crossings(grown), BASELINE)).toEqual({
      added: ['src/lib/chat/peer.ts -> src/lib/cdoc/chat/chat-app-ports'], removed: [],
    });
  });

  it('a remaining crossing whose baseline entry was removed fails', () => {
    expect(compareToBaseline(crossings(TREE), {}).added).toEqual(['src/components/p2p/P2PChat.tsx -> src/components/documents/chat-replica']);
  });

  it('a crossing that has gone must leave the baseline, so the list only shrinks', () => {
    const cut: Record<string, string> = { ...TREE, 'src/components/p2p/P2PChat.tsx': '' };
    expect(compareToBaseline(crossings(cut), BASELINE)).toEqual({ added: [], removed: ['src/components/p2p/P2PChat.tsx -> src/components/documents/chat-replica'] });
  });

  it('agrees with the baseline when nothing changed, and Docs importing itself is no crossing', () => {
    expect(crossings(TREE)).toEqual(BASELINE);
    expect(compareToBaseline(crossings(TREE), BASELINE)).toEqual({ added: [], removed: [] });
  });

  it('reads every kind of specifier, type-only and mocked ones included, and not commented ones', () => {
    const source: string = [
      "import type { A } from './a';", "export { B } from '@/b';", "import './c.css';", "const d = await import('./d');",
      "vi.mock('@/e', () => ({}));", "const f = await vi.importActual<typeof F>('./f');", "// import { g } from './g';", "/* import('./h') */",
    ].join('\n');
    expect(specifiers(source)).toEqual(['./a', '@/b', './c.css', './d', '@/e', './f']);
  });
});
