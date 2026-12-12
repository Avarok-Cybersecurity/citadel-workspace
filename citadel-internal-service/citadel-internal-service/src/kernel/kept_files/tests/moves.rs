use super::*;

/// The agent stops, the browser goes on, the agent is back: the whole round, with one name on
/// both sides and the browser's name used again in a second round.
#[tokio::test]
async fn files_received_while_the_agent_was_away_are_moved_to_it_beside_its_own() {
    let (browser, installed) = both().await;
    let big = vec![3u8; 2 * CHUNK + 17];
    let on_agent = installed.receives("photo.png", 1, b"the agent's").await;

    // The agent is away. Its file is with it; what arrives now is the browser's.
    browser.mirrors(&installed);
    assert_eq!(browser.opens(&on_agent, 1).await, Err(INSTALLED));
    let in_browser = browser.receives("photo.png", 2, &big).await;
    let empty = browser.receives("empty.txt", 3, b"").await;
    assert_eq!(browser.opens(&in_browser, 2).await, Ok(big.clone()));

    // It is back, and has the accounts first.
    installed.mirrors(&browser);
    assert_eq!(installed.opens(&in_browser, 2).await, Err(BROWSER));
    move_all(&browser, &installed).await;
    let opened = installed.opens(&on_agent, 1).await;
    assert_eq!(opened, Ok(b"the agent's".to_vec()));
    assert_eq!(installed.opens(&in_browser, 2).await, Ok(big.clone()));
    assert_eq!(installed.opens(&empty, 3).await, Ok(Vec::new()));
    assert!(!in_browser.exists() && !empty.exists(), "moved, not copied");
    assert!(browser.lists().await.is_empty());
    let saved = entries(installed.ledger.as_ref()).await.unwrap();
    let mut names: Vec<_> = saved
        .iter()
        .map(|e| e.file.saved.file_name().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["empty.txt", "photo (1).png", "photo.png"]);

    // Away again: the browser gives the name it gave before, and no entry opens another's file.
    let again = browser.receives("photo.png", 4, b"a third").await;
    assert_eq!(again, in_browser, "the test is of one path used twice");
    installed.mirrors(&browser);
    move_all(&browser, &installed).await;
    assert_eq!(installed.opens(&again, 4).await, Ok(b"a third".to_vec()));
    assert_eq!(installed.opens(&in_browser, 2).await, Ok(big));
}

/// Cut short after any step, the next move ends with the one good copy at the agent.
#[tokio::test]
async fn a_move_cut_short_loses_nothing_and_is_finished_by_the_next() {
    let (browser, installed) = both().await;
    let bytes = vec![5u8; 2 * CHUNK];
    let at = browser.receives("notes.txt", 1, &bytes).await;
    installed.mirrors(&browser);

    // Half the bytes, then nothing: the next move begins the file again.
    let file = browser.lists().await.remove(0);
    let (data, sha256) = browser.gives(&file.name, 0).await;
    let take = installed
        .keep
        .take(&installed.slot, file.clone(), 0, &data, sha256.as_deref());
    assert_eq!(take.await, Ok(KeptFileTaken::More));
    assert_eq!(installed.opens(&at, 1).await, Err(BROWSER));

    // Copied and recorded, and cut before the mirror, then before the removal.
    let settled = carry(&browser, &installed, &file).await.unwrap();
    assert!(at.exists(), "the copy is not removed for being sent");
    assert_eq!(carry(&browser, &installed, &file).await, Ok(settled));
    browser.mirrors(&installed);
    assert_eq!(browser.lists().await.len(), 1, "what is left is found");
    move_all(&browser, &installed).await;
    assert!(!at.exists());
    assert_eq!(installed.opens(&at, 1).await, Ok(bytes));
    // Joined, not written with "/": a resolved home on Windows is a \\?\ path, where "/" is no separator.
    let dir = std::path::Path::new(&installed.keep.store.home)
        .join("transfers")
        .join("9");
    let there = std::fs::read_dir(dir).unwrap().count();
    assert_eq!(there, 1, "one copy, and nothing half written");
}

#[tokio::test]
async fn a_copy_that_is_not_the_file_is_not_recorded_and_the_file_stays() {
    let (browser, installed) = both().await;
    let at = browser.receives("notes.txt", 1, b"as it was").await;
    installed.mirrors(&browser);
    let file = browser.lists().await.remove(0);
    let (_, sha256) = browser.gives(&file.name, 0).await;
    let damaged = installed
        .keep
        .take(
            &installed.slot,
            file.clone(),
            0,
            b"as it isn",
            sha256.as_deref(),
        )
        .await;
    assert!(damaged.unwrap_err().contains("not the file that was sent"));
    assert_eq!(installed.opens(&at, 1).await, Err(BROWSER));
    let wrong = KeptFileSettled::Copied {
        sha256: vec![0; 32],
    };
    browser.removes(&file.name, wrong).await.unwrap_err();
    let replaced = KeptFileSettled::Replaced;
    browser.removes(&file.name, replaced).await.unwrap_err();
    assert!(at.exists());
}

#[tokio::test]
async fn a_file_no_account_here_received_is_not_taken() {
    let (browser, installed) = both().await;
    browser.receives("notes.txt", 1, b"hello").await;
    let file = browser.lists().await.remove(0);
    assert_eq!(
        carry(&browser, &installed, &file).await,
        Ok(KeptFileTaken::Unknown)
    );
}

/// The owner reads its object back from whichever agent the holder uses now.
#[tokio::test]
async fn objects_held_for_a_peer_are_moved_and_the_newer_of_two_stays() {
    let (browser, installed) = both().await;
    let sealed = vec![8u8; 2 * CHUNK + 5];
    installed
        .holds_object("/older.bin", b"stored at the agent first")
        .await;
    browser
        .holds_object("/newer.bin", b"stored in the browser first")
        .await;
    // The clock of a file's time may be coarse.
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    browser.holds_object("/older.bin", &sealed).await;
    browser.holds_object("/docs/only here.bin", &sealed).await;
    installed
        .holds_object("/newer.bin", b"then at the agent")
        .await;

    move_all(&browser, &installed).await;
    assert!(browser.lists().await.is_empty());
    let read = |path: &str| {
        let at = installed.keep.store.held_object_file(PEER, path).unwrap();
        std::fs::read(at).unwrap()
    };
    assert_eq!(read("/docs/only here.bin"), sealed);
    assert_eq!(read("/older.bin"), sealed);
    assert_eq!(read("/newer.bin"), b"then at the agent");
    let held = installed
        .keep
        .store
        .held_object(PEER, "/docs/only here.bin");
    let held = held.await.unwrap().unwrap();
    assert_eq!(held.group_len, Some(CHUNK), "cut as its owner sealed it");
}

#[tokio::test]
async fn a_deleted_accounts_files_go_and_nothing_else_does() {
    let installed = Side::of(INSTALLED).await;
    let its = installed.receives("its.png", 1, b"its").await;
    let edited = installed.receives("edited.txt", 2, b"theirs").await;
    let others = installed
        .stores(
            "other.png",
            TransferType::FileTransfer,
            b"another account's",
        )
        .await;
    std::fs::write(&edited, b"the person's own words by now").unwrap();
    let received = removal::received_by(installed.ledger.as_ref(), INSTALLED).await;
    removal::remove(installed.keep.files.as_ref(), received.unwrap()).await;
    assert!(!its.exists(), "what it received is still there");
    assert!(others.exists() && edited.exists(), "more than that went");
}
