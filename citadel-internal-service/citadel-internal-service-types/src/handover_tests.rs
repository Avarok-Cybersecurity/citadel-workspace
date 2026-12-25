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
