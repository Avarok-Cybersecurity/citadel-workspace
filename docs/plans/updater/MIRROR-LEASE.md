# The mirror that failed on every reload

2026-12-20. Continues `docs/plans/updater/DEEP-DIVE.md`; grades of evidence as there.

The notice was then seen on every plain reload, with no update anywhere, and the browser's store
named a lease that had lapsed weeks before. A takeover from that copy put old records over new.

- **Mechanism (code, reproduced in tests).** Lease generations come from the clock and a renewal
  keeps its generation. A standby that knows a newer lease than the installed agent holds refuses
  to follow the older one (`LeaseHeld`) on every mirror, for good, and the refusal is decided in
  the browser, so the agent's log has nothing
  (`citadel-internal-service/citadel-internal-service/src/kernel/handover/lease_stuck_tests.rs`).
  The browser's own agent claiming the accounts while the installed one is away is one way there.
- **Not established:** how this machine's standby got ahead and stayed there. A page that opens on
  the installed agent while the standby's lease names the browser's agent already hands over
  (`citadel-internal-service/typescript-client/src/transport/handover-return.ts`), which ends it.
  The refusal text, now logged, will say which lease the standby held.
- **Recovery.** On a mirror refused over the lease, the page has the agent take a lease above
  both, once: by a hand-over where the browser's agent was the writer, so none of its records is
  dropped; carrying nothing where the standby only ever followed
  (`citadel-workspaces/src/lib/mobile-onboarding/lease-recovery.ts`).
- **One unwritable record** stopped a mirror's import before the lease was saved, with the same
  frozen copy as its result. A mirror now goes on past it and names it
  (`citadel-internal-service/citadel-internal-service/src/kernel/handover/poisoned_record_tests.rs`).
- **Refusals are logged at error** on the agent
  (`citadel-internal-service/citadel-internal-service/src/kernel/handover/respond.rs`) and the page.
- **A takeover from an old copy is never quiet:** the dialog says the copy's age and its cost
  beside "Use this browser instead" (`citadel-workspaces/src/lib/mobile-onboarding/claim-guard.ts`).
