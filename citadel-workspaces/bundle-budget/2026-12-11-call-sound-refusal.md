---
before: 364.87
after: 364.98
---
A browser may refuse to start a call's sound until the person touches the page. `CallAudioHost`
swallowed that, so the call looked healthy and was silent; it now loads `after-refused-play`, which
asks for the tap. The host is mounted above the router so sound outlives navigation, and it has to
hold the failed `play()` itself. What to say and the retry are in the lazy chunk.
