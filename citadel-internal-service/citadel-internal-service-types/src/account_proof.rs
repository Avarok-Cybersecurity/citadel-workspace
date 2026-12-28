//! How a page shows, on the connection it asks on, that its browser holds a copy of an account,
//! without sending the copy (docs/AGENT-HANDOVER.md). The agent says a number once, the browser's
//! own standby signs it with each account's signing key, and the agent checks each signature
//! against the key in its own record.

use crate::bytes_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;
use uuid::Uuid;

/// What a signature is made over, beside the account. Good for one answer on one connection.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountProofChallenge {
    /// Drawn when the agent started.
    #[debug(with = bytes_debug_fmt)]
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[serde(with = "crate::wire_bytes")]
    pub run: Vec<u8>,
    #[debug(with = bytes_debug_fmt)]
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[serde(with = "crate::wire_bytes")]
    pub number: Vec<u8>,
    /// The connection the number was given to.
    pub connection: Uuid,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountCopySignature {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[debug(with = bytes_debug_fmt)]
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[serde(with = "crate::wire_bytes")]
    pub signature: Vec<u8>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum AccountProofStep {
    /// A number to sign. It takes the place of one not answered yet.
    Ask,
    /// Signs with every account held. Done by the page's own agent alone; the installed one refuses.
    Sign(AccountProofChallenge),
    /// The signatures over the last number, which is spent whatever they are.
    Show(Vec<AccountCopySignature>),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum AccountProofAnswer {
    Challenge(AccountProofChallenge),
    Signed(Vec<AccountCopySignature>),
    /// The accounts this connection has shown it has, by any way, after this step.
    Proved {
        #[cfg_attr(feature = "typescript", ts(type = "Array<bigint>"))]
        cids: Vec<u64>,
    },
    /// The step was not done: why, in words.
    Failed(String),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountProof {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub answer: AccountProofAnswer,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::InternalServiceRequest;

    /// The agent's socket is JSON and its TCP connector bincode2; each step survives both.
    #[test]
    fn a_step_crosses_both_wires() {
        let steps = [
            AccountProofStep::Ask,
            AccountProofStep::Sign(AccountProofChallenge {
                run: vec![1; 32],
                number: vec![2; 32],
                connection: Uuid::new_v4(),
            }),
            AccountProofStep::Show(vec![AccountCopySignature {
                cid: u64::MAX,
                signature: vec![3; 3309],
            }]),
        ];
        for step in steps {
            let request = InternalServiceRequest::AccountProof {
                request_id: Uuid::new_v4(),
                step: step.clone(),
            };
            let json = serde_json::to_string(&request).unwrap();
            let binary = bincode2::serialize(&request).unwrap();
            let read: [InternalServiceRequest; 2] = [
                serde_json::from_str(&json).unwrap(),
                bincode2::deserialize(&binary).unwrap(),
            ];
            for request in read {
                let InternalServiceRequest::AccountProof { step: read, .. } = request else {
                    panic!("read as another request: {request:?}");
                };
                assert_eq!(read, step);
            }
        }
    }
}
