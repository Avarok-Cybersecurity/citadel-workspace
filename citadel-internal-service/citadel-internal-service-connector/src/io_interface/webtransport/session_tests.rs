use super::super::certs::StoredCert;
use super::*;
use citadel_io::tokio;

const ASK: &str =
    r#"{"Request":{"GetSessions":{"request_id":"7d0c7e0e-3f7a-4a51-9a51-1f4c4f6c0e01"}}}"#;

fn payload() -> InternalServicePayload {
    serde_json::from_str(ASK).unwrap()
}

#[tokio::test]
async fn frames_from_the_page_reach_the_kernel_as_payloads() {
    let (page, agent) = tokio::io::duplex(4096);
    let (agent_r, agent_w) = tokio::io::split(agent);
    let (page_r, mut page_w) = tokio::io::split(page);
    let (_sink, mut stream) = spawn_pumps(agent_r, agent_w, "https://work.avarok.net".into());
    write_frame(&mut page_w, ASK.as_bytes()).await.unwrap();
    write_frame(&mut page_w, b"not json").await.unwrap();
    write_frame(&mut page_w, ASK.as_bytes()).await.unwrap();
    let first = stream.next().await.unwrap().unwrap();
    assert_eq!(
        serde_json::to_value(first).unwrap(),
        serde_json::to_value(payload()).unwrap()
    );
    let bad = stream.next().await.unwrap().unwrap_err();
    assert_eq!(
        bad.kind(),
        io::ErrorKind::InvalidData,
        "a bad frame is reported, and reading goes on"
    );
    assert!(stream.next().await.unwrap().is_ok());
    drop(page_w);
    drop(page_r);
    assert!(
        stream.next().await.is_none(),
        "the page closing ends the stream"
    );
}

#[tokio::test]
async fn payloads_from_the_kernel_reach_the_page_as_frames() {
    let (page, agent) = tokio::io::duplex(4096);
    let (agent_r, agent_w) = tokio::io::split(agent);
    let (mut page_r, _page_w) = tokio::io::split(page);
    let (mut sink, _stream) = spawn_pumps(agent_r, agent_w, "https://work.avarok.net".into());
    assert_eq!(sink.origin(), "https://work.avarok.net");
    sink.send(payload()).await.unwrap();
    let frame = read_frame(&mut page_r).await.unwrap().unwrap();
    let got: serde_json::Value = serde_json::from_slice(&frame).unwrap();
    assert_eq!(got, serde_json::from_str::<serde_json::Value>(ASK).unwrap());
}

#[tokio::test]
async fn the_page_is_told_the_hashes_now_and_again_when_they_change() {
    let first = StoredCert::mint(1_800_000_000).unwrap();
    let next = StoredCert::mint(1_800_604_800).unwrap();
    let (tx, rx) = watch::channel(ServedCerts {
        served: first.clone(),
        next: [7; 32],
    });
    let (mut page, agent) = tokio::io::duplex(4096);
    let task = tokio::spawn(announce(agent, rx));

    let read = |frame: Vec<u8>| serde_json::from_slice::<serde_json::Value>(&frame).unwrap();
    let one = read(read_frame(&mut page).await.unwrap().unwrap());
    assert_eq!(
        one,
        serde_json::json!({"v": 1, "hashes": [hex(&first.hash()), hex(&[7; 32])]})
    );

    tx.send_replace(ServedCerts {
        served: first.clone(),
        next: next.hash(),
    });
    let two = read(read_frame(&mut page).await.unwrap().unwrap());
    assert_eq!(
        two,
        serde_json::json!({"v": 1, "hashes": [hex(&first.hash()), hex(&next.hash())]})
    );

    drop(tx);
    task.await.unwrap();
}

#[test]
fn hashes_are_64_lowercase_hex() {
    let cert = StoredCert::mint(1_800_000_000).unwrap();
    let text = hex(&cert.hash());
    assert_eq!(text.len(), 64);
    assert!(text
        .bytes()
        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
}
