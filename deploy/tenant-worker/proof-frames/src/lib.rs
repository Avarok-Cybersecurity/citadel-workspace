//! The server operations (citadel-multipath `ServerFrame`) as a proof script sees them: requests
//! built from plain values, replies rendered as JSON. Pure: what crosses the socket is
//! `ProofClient::server_frame`'s job (proof-client/src/server_frames.rs). Its own crate so it
//! tests natively; the client re-exports it into the wasm module.
//!
//! A device is an opaque hex string, the CBOR of the server's `DeviceId`, read from a `Devices`
//! reply. The script never builds one, so the shape of a device id stays the server's.

use citadel_multipath::ids::{Cid, Cursor, DeviceId, MessageId, Seq, Ttl};
use citadel_multipath::path::Held;
use citadel_multipath::server::proto::{Answer, Conversation, Op, ServerFrame};
use citadel_multipath::wire::{Header, Kind, SealedEnvelope};
use serde_json::{json, Value};
use wasm_bindgen::prelude::*;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Result<Vec<u8>, String> {
    if !text.len().is_multiple_of(2) {
        return Err(format!("odd-length hex: {text}"));
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).map_err(|e| format!("bad hex: {e}")))
        .collect()
}

fn device_hex(dev: &DeviceId) -> String {
    hex(&minicbor::to_vec(dev).expect("encoding into a Vec cannot fail"))
}

fn device(text: &str) -> Result<DeviceId, String> {
    minicbor::decode(&unhex(text)?).map_err(|e| format!("not a device id: {e}"))
}

fn request(id: u64, op: Op) -> Vec<u8> {
    ServerFrame::Request { id, op }.encode()
}

fn deposit(
    id: u64,
    from: &str,
    to: &str,
    message_id: &str,
    seq: u64,
    ct: Vec<u8>,
) -> Result<Vec<u8>, String> {
    let message: [u8; 16] = unhex(message_id)?
        .try_into()
        .map_err(|_| "a message id is 16 bytes".to_string())?;
    let to = device(to)?;
    let header = Header {
        id: MessageId(message),
        from_device: device(from)?,
        to_device: to,
        seq: Seq(seq),
        kind: Kind::Data,
        ttl: None::<Ttl>,
    };
    let env = SealedEnvelope { header, ct };
    let conversation = Conversation::Direct;
    Ok(request(
        id,
        Op::Deposit {
            to,
            env,
            ttl: None,
            conversation,
        },
    ))
}

fn held(cursor: &Cursor, item: &Held) -> Value {
    match item {
        Held::Envelope(env) => json!({
            "cursor": cursor.0, "kind": "envelope", "id": hex(&env.header.id.0),
            "from": device_hex(&env.header.from_device), "seq": env.header.seq.0, "ct": hex(&env.ct),
        }),
        Held::Expired(receipt) => {
            json!({ "cursor": cursor.0, "kind": "expired", "id": hex(&receipt.id.0) })
        }
    }
}

fn answer(answer: &Answer) -> Value {
    match answer {
        Answer::Published => json!({ "published": true }),
        Answer::Acked => json!({ "acked": true }),
        Answer::Devices(set, revocations) => {
            let devices: Vec<Value> = set.0.iter().map(|e| json!(device_hex(&e.device))).collect();
            json!({ "devices": devices, "revocations": revocations.is_some() })
        }
        Answer::Deposited(d) => json!({ "deposited": d.pointer.cursor.0 }),
        Answer::Taken(batch) => {
            let items: Vec<Value> = batch.0.iter().map(|(c, h)| held(c, h)).collect();
            json!({ "taken": items })
        }
        Answer::Forwarded(outcome) => json!({ "forwarded": format!("{outcome:?}") }),
    }
}

fn read(bytes: &[u8]) -> Result<String, String> {
    let frame = ServerFrame::decode(bytes).map_err(|e| format!("not a server frame: {e:?}"))?;
    let value = match frame {
        ServerFrame::Reply { id, answer: Ok(a) } => json!({ "id": id, "ok": answer(&a) }),
        ServerFrame::Reply { id, answer: Err(r) } => {
            json!({ "id": id, "refused": format!("{r:?}") })
        }
        ServerFrame::Forwarded(env) => json!({ "forwarded": hex(&env.header.id.0) }),
        ServerFrame::Expired(receipt) => json!({ "expired": hex(&receipt.id.0) }),
        ServerFrame::Request { id, .. } => json!({ "request": id }),
    };
    Ok(value.to_string())
}

#[wasm_bindgen]
pub fn frame_publish(id: u64, key: Vec<u8>) -> Vec<u8> {
    let key = citadel_multipath::path::DeviceKey(key);
    request(id, Op::Publish { key })
}

#[wasm_bindgen]
pub fn frame_devices(id: u64, cid: u64) -> Vec<u8> {
    request(id, Op::Devices { cid: Cid(cid) })
}

/// A Data envelope from device `from` to device `to` carrying `ct`, for `to`'s mailbox.
#[wasm_bindgen]
pub fn frame_deposit(
    id: u64,
    from: &str,
    to: &str,
    message_id: &str,
    seq: u64,
    ct: Vec<u8>,
) -> Result<Vec<u8>, JsError> {
    deposit(id, from, to, message_id, seq, ct).map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn frame_take(id: u64, after: u64, max: u32) -> Vec<u8> {
    request(
        id,
        Op::Take {
            after: Cursor(after),
            max,
        },
    )
}

#[wasm_bindgen]
pub fn frame_ack(id: u64, up_to: u64) -> Vec<u8> {
    request(
        id,
        Op::Ack {
            up_to: Cursor(up_to),
        },
    )
}

/// A server frame as JSON: `{id, ok}` or `{id, refused}` for a reply, or a pushed frame.
#[wasm_bindgen]
pub fn read_frame(bytes: &[u8]) -> Result<String, JsError> {
    read(bytes).map_err(|e| JsError::new(&e))
}

#[cfg(test)]
mod tests;
