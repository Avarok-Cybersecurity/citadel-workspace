//! What a start-up file lets the exit keep of its computer's connections.

use super::tests::{swapped, CLIENT};
use super::*;
use citadel_internal_service_types::vpn::VpnRecordsChoice;

#[test]
fn a_client_says_what_may_be_kept_of_it_and_agrees_to_no_less_than_it_asks_for() {
    const SAYS: &str = "records = \"server_setting\"\nrecords_days_agreed = 0\n";
    let says = |choice: &str, days: &str| {
        let keys = format!("records = {choice}\nrecords_days_agreed = {days}\n");
        parse(&swapped(CLIENT, SAYS, &keys)).map(|file| {
            let client = file.client.unwrap();
            (client.records, client.records_days_agreed)
        })
    };
    for (choice, days, read) in [
        ("\"server_setting\"", 7, VpnRecordsChoice::ServerSetting),
        ("\"on\"", 365, VpnRecordsChoice::On),
        ("\"off\"", 0, VpnRecordsChoice::Off),
    ] {
        assert_eq!(says(choice, &days.to_string()).unwrap(), (read, days));
    }
    for (choice, days) in [
        ("\"on\"", "0"),
        ("\"off\"", "1"),
        ("\"server_setting\"", "366"),
    ] {
        let why = says(choice, days).unwrap_err().to_string();
        assert!(why.contains("client.records_days_agreed"), "{why}");
    }
    for missing in [
        "records = \"server_setting\"\n",
        "records_days_agreed = 0\n",
    ] {
        let why = parse(&swapped(CLIENT, missing, ""))
            .unwrap_err()
            .to_string();
        assert!(why.contains(missing.split(' ').next().unwrap()), "{why}");
    }
}
