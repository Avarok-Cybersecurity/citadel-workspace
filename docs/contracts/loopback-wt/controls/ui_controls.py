"""Apply (or restore) three UI negative controls for the app harness. apply: back up, mutate, verify.
restore: copy back, bump mtime, verify byte-for-byte.   python3 -I ui_controls.py apply|restore"""
import os, shutil, sys, filecmp, tempfile
# The repository root: this file is in docs/contracts/loopback-wt/controls/.
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..'))
SRC = REPO + '/citadel-workspaces/src/lib/'
BAK = os.path.join(tempfile.gettempdir(), 'loopback-wt-controls', 'ui-bak')
CONTROLS = [
  ('A fragment left in the address bar', 'loopback-wt/bootstrap-wt-fragment.ts',
   "replace: (url: string): void => window.history.replaceState(window.history.state, '', url),",
   "replace: (_url: string): void => {},"),
  ('B link tried before the stored hash', 'mobile-onboarding/page-candidates.ts',
   """    webTransportCandidate('installed-agent-wt-stored', endpoint, deps, (): Promise<readonly string[]> => deps.storedHashes(endpoint.port)),
    webTransportCandidate('installed-agent-wt-link', endpoint, deps, async (): Promise<readonly string[]> => {
      const link: string | null = deps.linkHash(endpoint.port);
      return link === null ? [] : [link];
    }),""",
   """    webTransportCandidate('installed-agent-wt-link', endpoint, deps, async (): Promise<readonly string[]> => {
      const link: string | null = deps.linkHash(endpoint.port);
      return link === null ? [] : [link];
    }),
    webTransportCandidate('installed-agent-wt-stored', endpoint, deps, (): Promise<readonly string[]> => deps.storedHashes(endpoint.port)),"""),
  ('C stale store ignored', 'mobile-onboarding/installed-agent-evidence.ts',
   "  if (e.storedHashes) return 'ask-the-person';", "  if (false && e.storedHashes) return 'ask-the-person';"),
]
os.makedirs(BAK, exist_ok=True)
mode = sys.argv[1]
for name, rel, old, new in CONTROLS:
    path, bak = SRC + rel, BAK + '/' + rel.replace('/', '__')
    if mode == 'apply':
        shutil.copyfile(path, bak)
        src = open(path).read()
        assert src.count(old) == 1, f'{name}: pattern x{src.count(old)}'
        open(path, 'w').write(src.replace(old, new))
        assert new in open(path).read() and old not in open(path).read() or name.startswith('B'), f'{name}: not applied'
        assert open(path).read() != src
        print(f'applied {name}')
    else:
        shutil.copyfile(bak, path); os.utime(path, None)
        assert filecmp.cmp(bak, path, shallow=False), f'{name}: restore failed'
        print(f'restored {name}')
