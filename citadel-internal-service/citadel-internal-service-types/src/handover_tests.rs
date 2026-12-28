use super::AccountRecordKey::*;

#[test]
fn records_import_in_dependency_order_not_declaration_order() {
    let mut keys = vec![
        KeptSession { cid: 7 },
        DeviceStandings,
        MailboxKey { cid: 7 },
        Account { cid: 8 },
        Account { cid: 7 },
        PageValues,
        PeerPins,
        Identity,
        FileKeys,
        RevfsVault,
    ];
    keys.sort();
    assert_eq!(
        keys,
        vec![
            RevfsVault,
            FileKeys,
            Identity,
            PeerPins,
            DeviceStandings,
            Account { cid: 7 },
            Account { cid: 8 },
            MailboxKey { cid: 7 },
            KeptSession { cid: 7 },
            PageValues,
        ]
    );
}

/// As an agent and a page that know nothing of removal notes read and write it.
#[derive(serde::Serialize, serde::Deserialize)]
struct WithoutNotes {
    lease: Option<super::WriterLease>,
    records: Vec<super::AccountRecord>,
}

#[test]
fn records_with_notes_read_where_notes_are_not_known_and_the_other_way() {
    let note = crate::RemovalNote {
        cid: 7,
        act: crate::RemovalAct::Deleted,
        public_key: vec![1; 3],
        made_at_ms: 9,
        signature: vec![2; 3],
    };
    let settled = crate::SettledRemoval {
        cid: 7,
        made_at_ms: 9,
    };
    let given = super::AccountRecords {
        lease: None,
        records: vec![super::AccountRecord {
            key: Account { cid: 7 },
            generation: super::RecordGeneration { lease: 1, seq: 2 },
            bytes: None,
        }],
        removed: Some(vec![note]),
        settled: Some(vec![settled]),
        another: None,
    };
    let sent = serde_json::to_string(&given).unwrap();
    let read: WithoutNotes = serde_json::from_str(&sent).unwrap();
    assert_eq!(read.records, given.records);
    let back: super::AccountRecords =
        serde_json::from_str(&serde_json::to_string(&read).unwrap()).unwrap();
    assert_eq!((back.removed, back.settled), (None, None));
    let same: super::AccountRecords = serde_json::from_str(&sent).unwrap();
    assert_eq!(same, given);
}

/// As an agent and a page that know nothing of messages left beside read and write it.
#[derive(serde::Serialize, serde::Deserialize)]
struct WithoutUnsentApart {
    cid: u64,
    lease: super::WriterLease,
    written: Vec<super::AccountRecordKey>,
    request_id: Option<uuid::Uuid>,
}

#[test]
fn an_answer_with_messages_left_beside_reads_where_they_are_not_known_and_the_other_way() {
    let given = super::AccountRecordsImported {
        cid: 0,
        lease: super::WriterLease {
            holder: super::LeaseHolder::InstalledAgent,
            generation: 1,
            expires_at_ms: 2,
        },
        written: Vec::new(),
        request_id: None,
        holds: None,
        kept_own: None,
        unsent_apart: Some(vec![super::UnsentApart {
            cid: 7,
            server: "acme.example".to_string(),
            messages: 2,
        }]),
    };
    let sent = serde_json::to_string(&given).unwrap();
    let same: super::AccountRecordsImported = serde_json::from_str(&sent).unwrap();
    assert_eq!(same, given);
    let read: WithoutUnsentApart = serde_json::from_str(&sent).unwrap();
    let back: super::AccountRecordsImported =
        serde_json::from_str(&serde_json::to_string(&read).unwrap()).unwrap();
    assert_eq!(back.unsent_apart, None);
}
