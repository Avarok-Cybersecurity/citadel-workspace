//! How another window comes to a session: by claiming it, or by joining it with a secret.

use crate::identity::expect;
use crate::identity::p2p::End;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    ConfigCommand, InternalServiceRequest, InternalServiceResponse,
};
use std::error::Error;
use uuid::Uuid;

pub async fn manage_connection(
    end: &mut End,
    command: ConfigCommand,
) -> Result<(), Box<dyn Error>> {
    token_of(end, command).await.map(|_token| ())
}

/// `manage_connection`, and the token the answer carries; empty where it carries none.
pub async fn token_of(end: &mut End, command: ConfigCommand) -> Result<Vec<u8>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::ConnectionManagement {
        request_id,
        management_command: command,
    };
    common::send(&mut end.sink, request).await?;
    expect(&mut end.stream, |r| match r {
        InternalServiceResponse::ConnectionManagementSuccess(s)
            if s.request_id == Some(request_id) =>
        {
            Some(Ok(Vec::new()))
        }
        InternalServiceResponse::SessionAttached(s) if s.request_id == Some(request_id) => {
            Some(Ok(s.token))
        }
        InternalServiceResponse::ConnectionManagementFailure(f)
            if f.request_id == Some(request_id) =>
        {
            Some(Err(f.error.into()))
        }
        _ => None,
    })
    .await?
}
