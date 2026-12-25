//! The "What's new" announcements: which set the server answers for, and once per account.
//!
//! The kernel keeps, per account (CID), the last `NEW_FEATURES_VERSION` it answered
//! `ClaimNewFeatures` with `show_update: true` for, and answers true only when that differs from
//! this constant. So an account is shown each announcement set once, on whichever window, browser
//! or device asks first; the page works out which slides are due itself. This constant is the one
//! copy: the page's feature registry is checked against it by test, and keeps no version of its own.

/// Bump with every feature added to the page's announcement registry
/// (`citadel-workspaces/src/components/new-features/registry.ts`): each account is shown the set
/// once more on its next sign-in.
/// 1: Volunteer Mode.
/// 2: VPN (in a page built with the VPN flag; without it the page finds nothing due).
pub const NEW_FEATURES_VERSION: u32 = 2;
