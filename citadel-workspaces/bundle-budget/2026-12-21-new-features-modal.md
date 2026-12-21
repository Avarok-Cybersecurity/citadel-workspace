---
before: 406.76
after: 406.97
---
The new-features modal (a slideshow that opens once per account, first with the Volunteer Mode
invitation). What reaches the landing page, and why it cannot load later:
- The `featuresStep` first-run store and `earlierStepsClear` (lib/first-run-steps.ts), and the
  shared `useFirstRunReady` (components/first-run/use-first-run-ready.ts). The notification ask is
  on the landing path and must wait while the modal decides or shows, so the step it waits on is too.
- `NewFeaturesInBackground` (components/new-features/NewFeaturesInBackground.tsx): the few lines
  that import the modal after first paint and clear the step if that import fails.
- About twenty Tailwind utilities only the slideshow uses (its 560px width, the eyebrow tracking,
  its padding and line heights). Every class in src/ outside the Calendar lands in the landing
  stylesheet; the one lazy-stylesheet mechanism (scripts/lib/lazy-stylesheet.mjs) is wired for the
  Calendar alone.
Nothing else here reaches the landing path: the host, the registry, the slideshow, the volunteer
slide, the show-once store and the copy load in the AppNewFeatures chunk; the pause and play icons
in their own chunk (components/slideshow/slideshow-icons.ts); the pictures are public/ files that
are not precached and load only when the slide opens.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: the base
(feat/volunteer-relay) at 406.75, 406.74 and 406.76 KB; with this change at 406.97, 406.95 and
406.95 KB. The entry takes the larger figure of each.
