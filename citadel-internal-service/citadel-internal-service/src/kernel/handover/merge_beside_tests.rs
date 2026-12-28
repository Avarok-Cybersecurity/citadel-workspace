//! What a person made in one version of an account, in the other.

use super::*;

/// A page's own state and a document, in the browser's version.
async fn ordinary(browser: &Agent, n: u8) {
    let values = [
        (format!("last_sent-{ALICE}"), vec![n]),
        (format!("chat-recent:{ALICE}:#index"), vec![n]),
        (format!("cdoc-chat:{ALICE}:doc#base"), vec![n]),
        (format!("scratchpad:{ALICE}:file:{n:064}"), vec![n]),
    ];
    for (key, value) in values {
        let put = browser
            .accounts
            .store_byte_map_value(ALICE, 0, VALUES, &key, value);
        let _before = put.await.unwrap();
    }
}

async fn value(of: &Agent, key: &str) -> Option<Vec<u8>> {
    let value = of.accounts.get_byte_map_value(ALICE, 0, VALUES, key);
    value.await.unwrap()
}

#[tokio::test]
async fn five_ordinary_versions_are_put_together_and_take_no_place() {
    let (installed, browser) = both().await;
    let unsaid = browser
        .accounts
        .remove_byte_map_value(ALICE, 0, VALUES, "app:notes:said");
    let _gone = unsaid.await.unwrap();
    ordinary(&installed, 9).await;
    for n in 0..5u8 {
        ordinary(&browser, n).await;
        let now = 3 + u64::from(n) * 10;
        let _lease = browser.side.claim(now, TTL).await.unwrap();
        let taken = installed
            .takes(given(&browser, now + 1).await, now + 1)
            .await;
        assert!(!taken.written.contains(&KEY));
    }
    assert!(beside(&installed).await.is_empty());
    let doc = format!("cdoc-chat:{ALICE}:doc");
    assert_eq!(
        value(&installed, &format!("{doc}#base")).await.unwrap(),
        [9]
    );
    let list = value(&installed, &format!("{doc}#beside")).await.unwrap();
    let mut versions = Vec::new();
    for of in String::from_utf8(list).unwrap().lines() {
        versions.extend(
            value(&installed, &format!("{doc}#beside-{of}-base"))
                .await
                .unwrap(),
        );
    }
    assert_eq!(versions, [0, 1, 2, 3, 4]);
    for n in 0..5u8 {
        let file = format!("scratchpad:{ALICE}:file:{n:064}");
        assert_eq!(value(&installed, &file).await, Some(vec![n]));
    }
}

#[tokio::test]
async fn what_was_written_here_since_stays_when_the_browsers_version_is_taken() {
    let (installed, browser) = both().await;
    ordinary(&installed, 9).await;
    ordinary(&browser, 1).await;
    installed.side.restarted(LATER).await.unwrap();
    let _lease = browser.side.claim(LATER, TTL).await.unwrap();
    let taken = installed
        .takes(given(&browser, LATER + 1).await, LATER + 1)
        .await;
    assert!(taken.written.contains(&KEY));
    let doc = format!("cdoc-chat:{ALICE}:doc");
    assert_eq!(
        value(&installed, &format!("{doc}#base")).await.unwrap(),
        [1]
    );
    let of = String::from_utf8(value(&installed, &format!("{doc}#beside")).await.unwrap());
    let ours = format!("{doc}#beside-{}-base", of.unwrap());
    assert_eq!(value(&installed, &ours).await.unwrap(), [9]);
    let file = format!("scratchpad:{ALICE}:file:{:064}", 9);
    assert_eq!(value(&installed, &file).await, Some(vec![9]));
}
