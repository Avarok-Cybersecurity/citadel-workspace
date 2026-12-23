//! Volunteer Mode on this agent: each account's choice to forward for its peers, and its consent
//! to be carried by a volunteer (VOLUNTEER-RELAY.md §3.2). The choice is stored under the agent's
//! own keys ([`store`]), turned into the SDK's settings by a pure mapping ([`settings`]), given to
//! each session when it signs in and whenever it changes ([`apply`]), and what the session's
//! relaying then does is told to its windows ([`events`]).

pub(crate) mod apply;
pub(crate) mod events;
pub(crate) mod settings;
pub(crate) mod store;
