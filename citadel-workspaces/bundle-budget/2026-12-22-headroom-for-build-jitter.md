---
before: 406.89
after: 407.89
---
A deliberate 1 KB raise of the landing budget, with no code change: headroom for build jitter.
Rebuilding the same tree moves the measured landing path by more than the margin master had left,
so the gate failed on noise, not growth:
- master 1a1c49f34 failed Publish run 50989122120 with "406.89 KB landing critical path (budget
  406.89 KB)", "Over budget by 0.00 KB". The same tree had measured 406.88 KB in its merge-queue
  run, so 0.01 KB of headroom was all there was.
- Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile:
  origin/master at 406.86 and 406.87 KB; a branch whose landing CSS is byte-identical to master's
  at 406.92 and 406.86 KB. Two builds of one tree differ by up to 0.06 KB, roughly DRIFT_KB (0.07).
A budget with no headroom cannot tell growth from jitter, and every pull request would flake on it.
before is master's CI figure; after adds the headroom. Growth still has to be recorded in its own
entry: this one adds slack once, it does not wave through what a change adds.
