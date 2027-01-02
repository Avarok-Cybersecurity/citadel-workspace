//! The greeting tells a browser whether it may stage uploads and whether a native file
//! picker exists.

use crate::{InternalServiceResponse, ServiceConnectionAccepted};
use uuid::Uuid;

#[test]
fn this_agent_s_greeting_offers_staged_uploads() {
    let InternalServiceResponse::ServiceConnectionAccepted(greeting) =
        ServiceConnectionAccepted::greeting(Uuid::nil(), false, false, false, false, false)
    else {
        panic!("not a greeting")
    };
    assert!(greeting.stages_uploads);
}

fn greeting(native_picker: bool) -> ServiceConnectionAccepted {
    let InternalServiceResponse::ServiceConnectionAccepted(greeting) =
        ServiceConnectionAccepted::greeting(Uuid::nil(), false, native_picker, false, false, false)
    else {
        panic!("not a greeting")
    };
    greeting
}

#[test]
fn the_greeting_says_whether_a_native_picker_exists() {
    assert!(greeting(true).native_picker);
    // Negative control: a build without the dialogs must not claim them.
    assert!(!greeting(false).native_picker);
}

#[test]
fn an_agent_that_does_not_say_it_takes_what_a_browser_kept_takes_none() {
    let now = greeting(false);
    assert!(now.takes_kept_files && now.takes_kept_messages && now.takes_page_values);
    assert!(now.lends_file_keys && now.lists_record_copies && now.machine_stats);
    assert!(now.hands_back_redirects && now.opens_public_web);
    let mut older = serde_json::to_value(&now).unwrap();
    let fields = older.as_object_mut().unwrap();
    fields.remove("takes_kept_files").unwrap();
    fields.remove("takes_kept_messages").unwrap();
    fields.remove("takes_page_values").unwrap();
    fields.remove("lends_file_keys").unwrap();
    fields.remove("lists_record_copies").unwrap();
    fields.remove("machine_stats").unwrap();
    fields.remove("hands_back_redirects").unwrap();
    fields.remove("opens_public_web").unwrap();
    let older: ServiceConnectionAccepted = serde_json::from_value(older).unwrap();
    assert!(!older.takes_kept_files && !older.takes_kept_messages && !older.takes_page_values);
    assert!(!older.lends_file_keys && !older.lists_record_copies && !older.machine_stats);
    assert!(!older.hands_back_redirects && !older.opens_public_web);
}
