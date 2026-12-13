"""UI unit-test negative controls: mutate, run the vitest file, expect red, restore byte-for-byte."""
import os, shutil, subprocess, filecmp, tempfile
# The repository root: this file is in docs/contracts/loopback-wt/controls/.
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..'))
UI = REPO + '/citadel-workspaces'
BAK = os.path.join(tempfile.gettempdir(), 'loopback-wt-controls', 'ui-unit-bak')
CONTROLS = [
  ('strip gives way to recovery', 'src/lib/reconnect/agent-down-banner.ts',
   " && c.installedAgentRecovery !== 'needed';", ";",
   'src/lib/reconnect/__tests__/the-agent-down-strip-gives-way-to-the-menu-bar-recovery.test.ts'),
  ('browser takeover collapsed, not primary', 'src/lib/agent-problem-state.ts',
   "primary: { label: COPY.tryAgain, consequence: null, run: actions.tryAgain },",
   "primary: { label: COPY.useBrowser, consequence: null, run: actions.useBrowser },",
   'src/lib/__tests__/the-menu-bar-recovery-is-one-sentence-and-one-button.test.ts'),
]
os.makedirs(BAK, exist_ok=True)
red = 0
for name, rel, old, new, test in CONTROLS:
    path, bak = f'{UI}/{rel}', f"{BAK}/{rel.replace('/', '__')}"
    shutil.copyfile(path, bak)
    try:
        src = open(path).read(); assert src.count(old) == 1, f'{name}: pattern x{src.count(old)}'
        open(path, 'w').write(src.replace(old, new)); assert open(path).read() != src
        r = subprocess.run(['npx', 'vitest', 'run', '--maxWorkers=4', test], cwd=UI, capture_output=True, text=True, timeout=600)
        out = r.stdout + r.stderr
        ran = 'Tests ' in out
        print(('RED  ' if r.returncode != 0 and ran else 'GREEN' if ran else 'INVALID'), name); red += r.returncode != 0 and ran
    finally:
        shutil.copyfile(bak, path); os.utime(path, None)
        assert filecmp.cmp(bak, path, shallow=False), f'{name}: restore failed'
print(f'{red}/{len(CONTROLS)} red; restores verified')
