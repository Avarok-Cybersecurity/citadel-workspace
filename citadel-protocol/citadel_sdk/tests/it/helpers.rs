//! The shared test helpers that live outside this directory, loaded once for the whole binary
//! and named at the crate root (`use helpers::*` in main.rs), so `crate::dials` still resolves.

#[path = "../common/byte_stream.rs"]
pub(crate) mod byte_stream;
#[path = "../../../citadel_wire/tests/common/coturn.rs"]
pub(crate) mod coturn;
#[path = "../common/dials.rs"]
#[allow(dead_code)]
pub(crate) mod dials;
#[path = "../common/disk_holder.rs"]
pub(crate) mod disk_holder;
#[path = "../common/exchange_rig.rs"]
#[allow(dead_code)]
pub(crate) mod exchange_rig;
#[path = "../common/hand_sent_refusal.rs"]
#[allow(dead_code)]
pub(crate) mod hand_sent_refusal;
#[path = "../common/host_sql_server.rs"]
pub(crate) mod host_sql_server;
#[path = "../common/kex_identity.rs"]
#[allow(dead_code)]
pub(crate) mod kex_identity;
#[path = "../common/key_epoch_log.rs"]
#[allow(dead_code)]
pub(crate) mod key_epoch_log;
#[path = "../common/lane.rs"]
#[allow(dead_code)]
pub(crate) mod lane;
#[cfg(feature = "filesystem")]
#[path = "../common/object_requests.rs"]
pub(crate) mod object_requests;
#[path = "../common/negotiation_shell.rs"]
#[allow(dead_code)]
pub(crate) mod shell;
#[path = "../common/negotiation_shell_parts.rs"]
#[allow(dead_code)]
pub(crate) mod shell_parts;
#[path = "../../../citadel_user/tests/common/sqlite_host.rs"]
#[allow(dead_code)]
pub(crate) mod sqlite_host;
#[path = "../common/key_epoch_steps.rs"]
#[allow(dead_code)]
pub(crate) mod steps;
#[path = "../common/unanswered_exchange.rs"]
#[allow(dead_code)]
pub(crate) mod unanswered_exchange;
