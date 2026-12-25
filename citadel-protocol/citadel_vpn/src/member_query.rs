//! How a member's exit learns which accounts hold *Use VPN* (docs/plans/vpn/07 §7.10): it names
//! them in its `Hello` to the workspace server, and the server answers in its own `Hello` to
//! that node. Both ride in [`VpnHelloBody`](crate::VpnHelloBody), on the client-server lane
//! only. Pure: the server hands [`answer`] whether the node is advertised and who holds the
//! permission.

use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;

/// The most accounts one exit may name. A longer list is refused whole.
pub const MAX_ASKED: usize = 256;

/// The server's answer to the accounts a node named.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Verdicts {
    /// The admin does not advertise this node: nothing is said about any account.
    NotAdvertised,
    /// The node named more than [`MAX_ASKED`] accounts.
    TooMany { asked: u32 },
    /// For each account named, whether it holds *Use VPN* now.
    Each(BTreeMap<u64, bool>),
}

/// The server's answer to `asked` from a node, given whether the admin advertises that node and
/// whether each account holds the permission. `holds` is asked only for an advertised node.
pub fn answer(asked: &[u64], advertised: bool, holds: impl Fn(u64) -> bool) -> Verdicts {
    if !advertised {
        return Verdicts::NotAdvertised;
    }
    if asked.len() > MAX_ASKED {
        let asked = u32::try_from(asked.len()).unwrap_or(u32::MAX);
        return Verdicts::TooMany { asked };
    }
    Verdicts::Each(asked.iter().map(|cid| (*cid, holds(*cid))).collect())
}

/// For a field appended to a body after its first version: a body from before it has no bytes
/// for it and reads as `None`.
pub(crate) fn appended<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(deserializer).ok().flatten())
}

#[cfg(test)]
#[path = "member_query_tests.rs"]
mod tests;
