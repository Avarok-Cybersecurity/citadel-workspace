---
before: 385.33
after: 392.03
---
The owner-approved first screen (2026-12-14), both sizes measured on this machine: master at
11d34a606 (385.33) and this branch (392.03), +6.7 KB.

The first screen draws its card from the first frame and waits inside it, so what it draws while it
waits cannot load later: the sign-in form's silhouette and the parts it shares with the form
(SignInSilhouette.tsx, SignInCardParts.tsx), the card and its height glide (FirstScreenCard.tsx,
use-glide-height.ts), the card's wait and its voice to the pill and the dialog (first-screen-wait.ts,
use-first-screen-voice.ts, card-voice.ts), and the card's motion tiers (styles/first-screen-card.css).
The two-column layout and its statement replace the old placeholder (FirstScreenPending.tsx, removed).

What can wait still does: the form itself (LandingSignIn.tsx, Login.tsx) and the account cards
(WelcomeBack.tsx) are fetched while the silhouette shows, and the registration steps
(lazy-landing-steps.ts) when one is opened.
