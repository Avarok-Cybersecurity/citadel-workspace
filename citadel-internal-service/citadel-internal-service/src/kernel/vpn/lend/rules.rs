//! What a person's choices make of their exit. Pure: the machine's networks and the random bytes
//! are passed in.

use std::net::{IpAddr, Ipv4Addr};

use citadel_internal_service_types::vpn_offer::{
    VpnCannotLend, VpnOffer, VpnOfferRefusal, VpnOfferedTo,
};
use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{
    ExitRules, IfAddr, IpNet, MasqueradePorts, OwnNetworks, MAX_CONFIRMED, MAX_ROOMS,
};
use citadel_sdk::vpn::exit_config::{ExitRole, RecordsDefault, RecordsRule};
use citadel_sdk::vpn::os::Performance;
use citadel_vpn_helper_client::CannotShare;

use crate::kernel::vpn::standings::OfferedTo;

/// The longest a record is kept.
const MOST_DAYS: u16 = 365;
const MAX_PORTS: usize = 64;
/// Room for more than may be confirmed to one computer at a time.
const POOL_PREFIX: u8 = 22;
/// Public resolvers: the network's own is inside it, where nobody who borrows the line gets.
const RESOLVERS: [IpAddr; 2] = [
    IpAddr::V4(Ipv4Addr::new(9, 9, 9, 9)),
    IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1)),
];
/// The network a provider commonly gives one customer: every other /64 of it is theirs too.
const CUSTOMER_V6: u8 = 56;

/// Whether `offer` can be saved.
pub(super) fn check(offer: &VpnOffer) -> Result<(), VpnOfferRefusal> {
    if let VpnOfferedTo::Chosen { people, rooms } = &offer.to {
        if people.len() > MAX_CONFIRMED {
            let max = MAX_CONFIRMED as u16;
            return Err(VpnOfferRefusal::TooManyPeople { max });
        }
        if rooms.len() > MAX_ROOMS {
            let max = MAX_ROOMS as u16;
            return Err(VpnOfferRefusal::TooManyRooms { max });
        }
        if offer.enabled && people.is_empty() && rooms.is_empty() {
            return Err(VpnOfferRefusal::NobodyChosen);
        }
    }
    if offer.blocked_ports.len() > MAX_PORTS {
        let max = MAX_PORTS as u16;
        return Err(VpnOfferRefusal::TooManyPorts { max });
    }
    if !(1..=MOST_DAYS).contains(&offer.records.days) || offer.records.most_mb == 0 {
        return Err(VpnOfferRefusal::BadRecords);
    }
    let limits = offer.limits;
    match limits.per_person_kbps > 0 && limits.per_person_kbps <= limits.total_kbps {
        true => Ok(()),
        false => Err(VpnOfferRefusal::BadLimits),
    }
}

/// Whom the exit serves by name or as everybody, and the rooms the workspace server is told.
pub(super) fn offered(to: &VpnOfferedTo) -> (OfferedTo, Vec<String>) {
    match to {
        VpnOfferedTo::Everybody => (OfferedTo::Workspace, Vec::new()),
        VpnOfferedTo::Chosen { people, rooms } => {
            let people = people.iter().copied().collect();
            (OfferedTo::Chosen(people), rooms.clone())
        }
    }
}

/// Whether an exit running for `was` need not start anew to do as `now` says.
pub(super) fn same_exit(was: &VpnOffer, now: &VpnOffer) -> bool {
    was.limits == now.limits && was.blocked_ports == now.blocked_ports && was.records == now.records
}

/// Addresses for the clients that none of the networks in `taken` uses, picked with `random`.
pub(super) fn pool(taken: &[(IpAddr, u8)], random: impl Fn() -> [u8; 2]) -> Option<IpNet> {
    let taken: Vec<IpNet> = taken
        .iter()
        .filter_map(|(addr, prefix)| Some(IfAddr::new(*addr, *prefix).ok()?.network()))
        .collect();
    (0..256).find_map(|_| {
        let [a, b] = random();
        let addr = Ipv4Addr::new(10, a, b & 0b1111_1100, 0);
        let pool = IpNet::new(addr.into(), POOL_PREFIX).ok()?;
        (!taken.iter().any(|net| net.overlaps(&pool))).then_some(pool)
    })
}

/// The exit `offer` asks for, its clients in `pool`, known to them as `label`.
pub(super) fn role(offer: &VpnOffer, pool: IpNet, label: String) -> ExitRole {
    ExitRole {
        label,
        region: None,
        rules: ExitRules {
            v4_pool: Some(pool),
            v6_prefix: None,
            resolvers: RESOLVERS.to_vec(),
            block_private_destinations: true,
            block_outgoing_mail: true,
            blocked_ports: offer.blocked_ports.clone(),
            new_connections_per_second: 50,
            new_connections_per_second_total: 200,
            tracked_connections: 2048,
            tracked_connections_total: 8192,
            masquerade_ports: MasqueradePorts::Any,
        },
        limit: ResourceLimit {
            total: Bound::AtMost(offer.limits.total_kbps),
            per_peer: Bound::AtMost(offer.limits.per_person_kbps),
        },
        records: RecordsRule {
            default: match offer.records.on {
                true => RecordsDefault::On,
                false => RecordsDefault::Off,
            },
            days: offer.records.days,
            most_bytes: u64::from(offer.records.most_mb) * 1_000_000,
        },
        profile: Performance::Balanced,
        machine: None,
    }
}

/// `own`, and round each IPv6 network in it the one its provider gave the customer.
pub(super) fn widened(own: &OwnNetworks) -> OwnNetworks {
    let nets = own.nets().iter().map(|net| match net.addr() {
        IpAddr::V6(addr) if net.prefix() > CUSTOMER_V6 => {
            let kept = u128::from(addr) & (u128::MAX << (128 - u32::from(CUSTOMER_V6)));
            IpNet::new(IpAddr::V6(kept.into()), CUSTOMER_V6).unwrap_or(*net)
        }
        _ => *net,
    });
    OwnNetworks::new(&nets.collect::<Vec<_>>())
}

pub(super) fn reason(why: CannotShare) -> VpnCannotLend {
    match why {
        CannotShare::NotOnThisSystem => VpnCannotLend::NotOnThisSystem,
        CannotShare::NotInstalledThisWay => VpnCannotLend::NotInstalledThisWay,
        CannotShare::NeedsUpdate => VpnCannotLend::NeedsUpdate,
        CannotShare::NotAllowed => VpnCannotLend::NotAllowed,
        CannotShare::AnotherPersons => VpnCannotLend::AnotherPersons,
        CannotShare::AlreadyShared => VpnCannotLend::AlreadyShared,
        CannotShare::NoUplink => VpnCannotLend::NoUplink,
        CannotShare::FirewallForbids => VpnCannotLend::FirewallForbids,
        CannotShare::Overlap => VpnCannotLend::Overlap,
        CannotShare::Refused(_) | CannotShare::Failed => VpnCannotLend::Failed,
        CannotShare::Unrestored => VpnCannotLend::Unrestored,
        CannotShare::HelperGone => VpnCannotLend::HelperGone,
    }
}

#[cfg(test)]
#[path = "rules_tests.rs"]
mod tests;
