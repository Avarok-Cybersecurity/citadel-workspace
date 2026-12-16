//! The size of a request's future. Every request a window sends (each chat message, each call's
//! media frame, each LocalDB read ILM makes) allocates it and moves it into its own task, so its
//! size is paid per request. The handlers whose futures are large are boxed in the dispatch, which
//! would otherwise be as large as the largest of them (12 KB, registering an identity).

use super::handle_request;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::in_memory::InMemoryInterface;
use citadel_internal_service_types::InternalServiceRequest;
use citadel_sdk::prelude::StackedRatchet;
use uuid::Uuid;

/// The largest a request's future may be: the inline handlers (LocalDB, media, sessions) are
/// each under 1 KiB, and the dispatch adds the request and the gates' state.
const MAX_REQUEST_FUTURE_BYTES: usize = 1536;

#[test]
fn a_request_s_future_stays_small() {
    let transfers = tempfile::tempdir().expect("temp dir");
    let (_connector, svc): (_, CitadelWorkspaceService<InMemoryInterface, StackedRatchet>) =
        CitadelWorkspaceService::new_in_memory(
            crate::SERVER_RECONNECT,
            crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
            crate::kernel::requests::file::os_launcher_fake::recording(),
            citadel_sdk::prelude::CertVerification::SelfSignedAccepted,
        );
    let request = InternalServiceRequest::GetSessions {
        request_id: Uuid::new_v4(),
    };
    // Made, never polled: its size is that of the dispatch, whichever request it carries.
    let future = handle_request(&svc, Uuid::new_v4(), request);
    let size = std::mem::size_of_val(&*future);
    println!("a request's future: {size} bytes");
    assert!(
        size <= MAX_REQUEST_FUTURE_BYTES,
        "a request's future is {size} bytes, over {MAX_REQUEST_FUTURE_BYTES}"
    );
}
