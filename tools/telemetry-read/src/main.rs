//! The I/O around lib.rs: the key file, then control-request's clock, randomness and HTTPS.
//! Exits non-zero, saying why, on the first failure; a refusal from the control plane is printed
//! as it was answered.

use citadel_support_signature::{SupportAction, SupportSigningKey, NONCE_LEN};
use control_request::io::{nonce, now_ms, post_json};
use release_sign::keyfile::{create_seed_file, read_seed_file};
use std::process::ExitCode;
use telemetry_read::{inbox, parse, request, Command, Control, USAGE};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = parse(&args)
        .map_err(|e| format!("{e}\n{USAGE}"))
        .and_then(run);
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("telemetry-read: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run(command: Command) -> Result<(), String> {
    match command {
        Command::Keygen { private_key } => {
            let key = SupportSigningKey::from_seed(&*create_seed_file(&private_key)?);
            println!("{}", key.public_key_hex());
            Ok(())
        }
        Command::Read {
            control,
            private_key,
            action,
        } => {
            let key = SupportSigningKey::from_seed(&*read_seed_file(&private_key)?);
            println!("{}", ask(&key, &control, action)?);
            Ok(())
        }
        Command::Inbox {
            control,
            private_key,
            after,
        } => {
            let key = SupportSigningKey::from_seed(&*read_seed_file(&private_key)?);
            let inbox = inbox::read(after, |action| ask(&key, &control, action))?;
            println!("{inbox:#}");
            Ok(())
        }
    }
}

/// One signed request and the control plane's answer.
fn ask(
    key: &SupportSigningKey,
    control: &Control,
    action: SupportAction,
) -> Result<String, String> {
    let nonce = nonce::<NONCE_LEN>()?;
    let url = format!("{}{}", control.origin, Command::path(&action));
    let signed = key.sign(&request(control, action, &nonce, now_ms()?));
    let body = serde_json::to_string(&signed).map_err(|e| e.to_string())?;
    post_json(&url, body)
}
