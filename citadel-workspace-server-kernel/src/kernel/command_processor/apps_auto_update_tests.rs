//! An update the server chose is decided again under the lock, by what is stored by then.

use super::apps::Caller;
use super::apps_auto_update::{newest_held, UPDATES_ACTOR};
use super::apps_update::{take, Taking};
use crate::kernel::apps::test_support::workspace;
use crate::kernel::apps::test_updates::{built_with, install_after_building, read};
use citadel_workspace_types::app_updates::UpdateMode;
use citadel_workspace_types::apps_responses::AppsResponse;

#[tokio::test]
async fn an_install_set_to_ask_first_since_it_was_chosen_is_left_as_it_is() {
    let kernel = workspace().await;
    let id = install_after_building(&kernel, "1.0.0").await;
    built_with(&kernel, "1.0.1").await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    for (mode, runs) in [
        (UpdateMode::AskFirst, "1.0.0"),
        (UpdateMode::Automatic, "1.0.1"),
    ] {
        let install = read(&kernel, &id).await;
        let offered = newest_held(&kernel, &install).await.unwrap().unwrap();
        let mut settings = backend.update_settings(&id).await.unwrap();
        settings.mode = mode;
        backend.save_update_settings(&id, &settings).await.unwrap();
        let caller = Caller {
            user: UPDATES_ACTOR,
            cid: None,
            now: 1,
        };
        let answer = take(&kernel, &caller, &install, offered, Taking::ByItself).await;
        let answer = answer.unwrap_or_else(|_| panic!("{mode:?} is not refused"));
        let taken = matches!(answer, AppsResponse::Updated { .. });
        assert_eq!(taken, mode == UpdateMode::Automatic);
        assert_eq!(read(&kernel, &id).await.version, runs);
    }
}
