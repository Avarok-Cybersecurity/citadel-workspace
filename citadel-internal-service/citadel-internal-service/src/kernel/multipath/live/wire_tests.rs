//! The UI wire's conversions.

use super::*;

#[test]
fn a_device_crosses_the_wire_and_back_and_a_bad_id_is_refused() {
    let device = DeviceId {
        cid: Cid(7),
        device: [0xab; 16],
    };
    let wire = to_wire_device(device);
    assert_eq!(wire.device_hex, "ab".repeat(16));
    assert_eq!(device_of_wire(&wire), Ok(device));
    for bad in ["AB".repeat(16), "ab".repeat(15), "zz".repeat(16)] {
        let wire = MailboxDevice {
            cid: 7,
            device_hex: bad,
        };
        assert!(device_of_wire(&wire).is_err());
    }
}

#[test]
fn each_refusal_is_typed() {
    let id = Uuid::nil();
    let cases = [
        (SendError::NoRecipients, MailboxRefusal::NoRecipients),
        (
            SendError::TooManyRecipients { devices: 9, cap: 8 },
            MailboxRefusal::TooManyRecipients { devices: 9, cap: 8 },
        ),
        (
            SendError::Outbox(OutboxRefusal::BytesFull { cap: 5 }),
            MailboxRefusal::OutboxBytesFull { cap: 5 },
        ),
        (
            SendError::NoDevices(Cid(3)),
            MailboxRefusal::NoDevices { cid: 3 },
        ),
    ];
    for (err, want) in cases {
        match sent(1, id, Err(err)) {
            InternalServiceResponse::MailboxFailure(f) => assert_eq!(f.refusal, want),
            other => panic!("{other:?}"),
        }
    }
}
