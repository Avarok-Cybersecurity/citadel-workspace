//! The key file I/O around lib.rs. Prints only the public key; exits non-zero, saying why, on
//! the first failure.

use citadel_support_signature::OperatorSigningKey;
use operator_key::{parse, Command, USAGE};
use release_sign::keyfile::{create_seed_file, read_seed_file};
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = parse(&args)
        .map_err(|e| format!("{e}\n{USAGE}"))
        .and_then(|command| {
            let seed = match &command {
                Command::Keygen { private_key } => create_seed_file(private_key)?,
                Command::Public { private_key } => read_seed_file(private_key)?,
            };
            println!("{}", OperatorSigningKey::from_seed(&seed).public_key_hex());
            Ok(())
        });
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("operator-key: {e}");
            ExitCode::FAILURE
        }
    }
}
