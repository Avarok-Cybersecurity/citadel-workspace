//! `registry-authority-keygen <organisation secrets public key, base64>`: draws a new Registry
//! Authority seed and prints, as JSON, its public key, fingerprint and the seed sealed to the
//! organisation's key, ready for `PUT /orgs/{org}/actions/secrets/{name}`. The seed itself is
//! never printed (authority_keygen.rs).

use crypto_box::aead::OsRng;
use first_party_signer::authority_keygen::{parse_org_public_key, seal_new_authority_key};
use std::process::ExitCode;

fn run() -> Result<String, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [org_key] = &args[..] else {
        return Err("usage: registry-authority-keygen <organisation public key, base64>".into());
    };
    let sealed = seal_new_authority_key(&parse_org_public_key(org_key)?, &mut OsRng)?;
    Ok(serde_json::json!({
        "public_key": sealed.public_key,
        "fingerprint": sealed.fingerprint,
        "encrypted_value": sealed.encrypted_value,
    })
    .to_string())
}

fn main() -> ExitCode {
    match run() {
        Ok(json) => {
            println!("{json}");
            ExitCode::SUCCESS
        }
        Err(why) => {
            eprintln!("registry-authority-keygen: {why}");
            ExitCode::FAILURE
        }
    }
}
