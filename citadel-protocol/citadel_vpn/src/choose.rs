//! `choose` (docs/plans/vpn/03-roles-and-capabilities.md §3.9): which server to use. In order:
//! the one the person pinned; the one that last worked; the lowest measured round trip among those
//! connected; the admin's order. A person is never picked unless pinned, nor is a workspace server
//! added since the person agreed to the list (11, threat 3: a list that grows does not move
//! anyone's traffic until they look). An unmeasured server is never ranked as measured.

/// One server the client could use.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Choice {
    pub cid: u64,
    /// From the workspace's signed list (else a person's own offer).
    pub from_workspace: bool,
    /// Its position in the admin's list; people come after every workspace server.
    pub admin_order: usize,
    /// Round trip on an existing connection, when measured.
    pub rtt_ms: Option<u32>,
    /// Not on the list the person agreed to, and not acknowledged since.
    pub new_since_agreed: bool,
}

/// The server to use, skipping `failed` (the one that just stopped, when failing over).
pub fn choose(
    candidates: &[Choice],
    pinned: Option<u64>,
    last_worked: Option<u64>,
    failed: &[u64],
) -> Option<u64> {
    let usable = |c: &&Choice| !failed.contains(&c.cid);
    if let Some(pin) = pinned {
        return candidates
            .iter()
            .filter(usable)
            .find(|c| c.cid == pin)
            .map(|c| c.cid);
    }
    let workspace: Vec<&Choice> = candidates
        .iter()
        .filter(usable)
        .filter(|c| c.from_workspace && !c.new_since_agreed)
        .collect();
    if let Some(last) = last_worked.filter(|l| workspace.iter().any(|c| c.cid == *l)) {
        return Some(last);
    }
    let measured = workspace
        .iter()
        .filter_map(|c| c.rtt_ms.map(|rtt| (rtt, c.admin_order, c.cid)))
        .min();
    if let Some((_, _, cid)) = measured {
        return Some(cid);
    }
    workspace
        .iter()
        .min_by_key(|c| c.admin_order)
        .map(|c| c.cid)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(cid: u64, from_workspace: bool, admin_order: usize, rtt_ms: Option<u32>) -> Choice {
        Choice {
            cid,
            from_workspace,
            admin_order,
            rtt_ms,
            new_since_agreed: false,
        }
    }

    #[test]
    fn the_order_of_preference() {
        let all = [
            c(1, true, 0, None),
            c(2, true, 1, Some(80)),
            c(3, true, 2, Some(20)),
            c(9, false, 3, Some(1)),
        ];
        assert_eq!(choose(&all, Some(9), Some(2), &[]), Some(9));
        assert_eq!(choose(&all, None, Some(2), &[]), Some(2));
        assert_eq!(choose(&all, None, None, &[]), Some(3));
        assert_eq!(choose(&all, None, None, &[3, 2]), Some(1));
        assert_eq!(choose(&all, None, Some(2), &[2]), Some(3));
    }

    #[test]
    fn a_person_is_never_picked_automatically() {
        assert_eq!(choose(&[c(9, false, 0, Some(1))], None, Some(9), &[]), None);
    }

    #[test]
    fn a_failed_pin_is_not_replaced() {
        assert_eq!(choose(&[c(1, true, 0, None)], Some(1), None, &[1]), None);
    }

    #[test]
    fn a_server_new_since_the_agreement_is_never_picked_automatically() {
        let new = Choice {
            new_since_agreed: true,
            ..c(7, true, 0, Some(1))
        };
        let all = [new.clone(), c(1, true, 1, Some(90))];
        assert_eq!(choose(&all, None, None, &[]), Some(1));
        assert_eq!(
            choose(&all, None, Some(7), &[]),
            Some(1),
            "not even as last worked"
        );
        assert_eq!(choose(&[new], None, None, &[]), None);
        assert_eq!(
            choose(&all, Some(7), None, &[]),
            Some(7),
            "a pin is the person's own choice"
        );
    }
}
