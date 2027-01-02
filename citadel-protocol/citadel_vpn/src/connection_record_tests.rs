use crate::connection_record::{first_line, kept_on, ConnectionRecord};

fn record(protocol: u8) -> ConnectionRecord {
    ConnectionRecord {
        start: 1_798_502_399,
        end: 1_798_502_400,
        member: 7,
        protocol,
        destination: "2001:db8::7".parse().unwrap(),
        port: 443,
        sent: 10,
        received: 20,
    }
}

#[test]
fn a_line_says_the_eight_fields_and_nothing_else() {
    assert_eq!(
        record(6).to_string(),
        "2026-12-28T23:59:59Z\t2026-12-29T00:00:00Z\t7\ttcp\t2001:db8::7\t443\t10\t20"
    );
    let named = |p| record(p).to_string().split('\t').nth(3).unwrap().to_owned();
    assert_eq!(
        [17, 1, 58, 132].map(named),
        ["udp", "icmp", "icmp", "132"].map(str::to_owned)
    );
    let fields = first_line(30).lines().nth(1).unwrap().split('\t').count();
    assert_eq!(fields, record(6).to_string().split('\t').count());
}

#[test]
fn it_belongs_to_the_day_it_began() {
    assert_eq!(record(6).day(), 1_798_502_400 / 86_400 - 1);
}

#[test]
fn a_file_stays_for_exactly_the_days_and_a_longer_time_never_reaches_back() {
    let begun = first_line(3);
    let stays = |today, days| kept_on(today, 100, &begun, days).unwrap();
    assert!(stays(100, 3) && stays(102, 3) && !stays(103, 3));
    assert!(!stays(103, 365), "a longer time");
    assert!(stays(100, 1) && !stays(101, 1), "a shorter time");
    assert_eq!(kept_on(100, 100, "something else", 3), None);
}
