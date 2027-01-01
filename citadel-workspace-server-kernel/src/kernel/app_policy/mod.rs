//! A workspace's rules about apps (`citadel_workspace_types::app_policy`): the kernel's decisions
//! about reading and changing them, pure.
//!
//! `resolve` works out the grants a rule writes, `edit` applies a change and says what changed,
//! `authority` whose rules an editor may change, `setup` builds the first rules, `effects` what a
//! change does to the apps people use, and `reach` what the rules leave of one install for one
//! person: the one place a rule takes effect.
//!
//! The request handler is `command_processor::app_policy`, the store
//! `transaction::app_policy_store`.

pub mod authority;
pub mod edit;
pub mod effects;
pub mod grown;
pub mod reach;
pub mod resolve;
pub mod setup;

#[cfg(test)]
mod authority_tests;
#[cfg(test)]
mod effects_tests;
#[cfg(test)]
mod kernel_bypass_tests;
#[cfg(test)]
mod kernel_edit_tests;
#[cfg(test)]
mod kernel_escalation_tests;
#[cfg(test)]
mod kernel_install_policy_tests;
#[cfg(test)]
mod kernel_narrowing_tests;
#[cfg(test)]
mod kernel_people_tests;
#[cfg(test)]
mod kernel_setup_tests;
#[cfg(test)]
mod kernel_unset_tests;
#[cfg(test)]
mod kernel_update_policy_tests;
#[cfg(test)]
mod resolve_tests;
#[cfg(test)]
mod setup_tests;
#[cfg(test)]
pub(crate) mod test_policy;
