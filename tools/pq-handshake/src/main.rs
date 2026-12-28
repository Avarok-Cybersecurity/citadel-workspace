//! The release smoke's TLS client for the agent (scripts/smoke-agent.sh). The agent's loopback
//! admits the browser's post-quantum key exchange alone (X25519MLKEM768), which neither curl,
//! openssl s_client nor Python's ssl offers on every runner, so the smoke speaks through this:
//!
//! - `status <host> <port> <origin> [--classical]`: a WebSocket handshake; prints the response's
//!   status line, or `refused: <why>`;
//! - `send <host> <port> <origin> <payload>`: the handshake, then one masked text frame; prints
//!   `sent`, or `refused: <why>` and exits 2;
//! - `first <host> <port> <origin>`: the handshake, then the agent's first message; prints `served`,
//!   or `refused: <why>` with the HTTP status or the close code;
//! - `cert-pem <host> <port>`: the certificate the agent serves, as PEM.
//!
//! TLS 1.3 against the web PKI, offering what a current browser offers (X25519MLKEM768, then
//! X25519), or with `--classical` the classical groups alone, as a browser without ML-KEM does.
//! The TCP connection goes to 127.0.0.1: the agent under test, whatever `host` resolves to.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

use rustls::crypto::aws_lc_rs::{default_provider, kx_group};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, ClientConnection, RootCertStore, StreamOwned};

const TIMEOUT: Duration = Duration::from_secs(8);

mod first;

type Tls = StreamOwned<ClientConnection, TcpStream>;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["status", host, port, origin] => print_status(host, port, origin, false),
        ["status", host, port, origin, "--classical"] => print_status(host, port, origin, true),
        ["first", host, port, origin] => {
            let first = connect(host, port, false)
                .and_then(|tls| upgrade(tls, host, port, origin))
                .and_then(|(status, mut stream)| first::first_message(&status, &mut stream));
            println!(
                "{}",
                first.map_or_else(|why| format!("refused: {why}"), |()| "served".into())
            );
        }
        ["send", host, port, origin, payload] => match send(host, port, origin, payload) {
            Ok(()) => println!("sent"),
            Err(why) => {
                println!("refused: {why}");
                std::process::exit(2);
            }
        },
        ["cert-pem", host, port] => match cert_pem(host, port) {
            Ok(pem) => print!("{pem}"),
            Err(why) => {
                eprintln!("refused: {why}");
                std::process::exit(2);
            }
        },
        _ => {
            eprintln!(
                "usage: pq-handshake status <host> <port> <origin> [--classical]\n       \
                 pq-handshake send <host> <port> <origin> <payload>\n       \
                 pq-handshake first <host> <port> <origin>\n       \
                 pq-handshake cert-pem <host> <port>"
            );
            std::process::exit(64);
        }
    }
}

fn print_status(host: &str, port: &str, origin: &str, classical: bool) {
    match connect(host, port, classical).and_then(|tls| upgrade(tls, host, port, origin)) {
        Ok((status, _)) => println!("{status}"),
        Err(why) => println!("refused: {why}"),
    }
}

fn provider(classical: bool) -> CryptoProvider {
    let kx_groups = if classical {
        vec![kx_group::X25519, kx_group::SECP256R1, kx_group::SECP384R1]
    } else {
        vec![kx_group::X25519MLKEM768, kx_group::X25519]
    };
    CryptoProvider {
        kx_groups,
        ..default_provider()
    }
}

fn connect(host: &str, port: &str, classical: bool) -> Result<Tls, String> {
    let roots = RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = ClientConfig::builder_with_provider(Arc::new(provider(classical)))
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let name = ServerName::try_from(host.to_string()).map_err(|e| e.to_string())?;
    let tls = ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
    let tcp = TcpStream::connect(format!("127.0.0.1:{port}")).map_err(|e| e.to_string())?;
    tcp.set_read_timeout(Some(TIMEOUT))
        .map_err(|e| e.to_string())?;
    tcp.set_write_timeout(Some(TIMEOUT))
        .map_err(|e| e.to_string())?;
    let mut stream = StreamOwned::new(tls, tcp);
    while stream.conn.is_handshaking() {
        stream
            .conn
            .complete_io(&mut stream.sock)
            .map_err(|e| e.to_string())?;
    }
    Ok(stream)
}

/// The WebSocket upgrade: the response's status line, and the stream after its headers.
fn upgrade(
    mut tls: Tls,
    host: &str,
    port: &str,
    origin: &str,
) -> Result<(String, BufReader<Tls>), String> {
    let request = format!(
        "GET / HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\
         Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Origin: {origin}\r\n\r\n"
    );
    tls.write_all(request.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(tls);
    let mut status = String::new();
    reader.read_line(&mut status).map_err(|e| e.to_string())?;
    let status = status.trim_end().to_string();
    if status.is_empty() {
        return Err("the connection closed without an answer".into());
    }
    loop {
        let mut header = String::new();
        let read = reader.read_line(&mut header).map_err(|e| e.to_string())?;
        if read == 0 || header == "\r\n" {
            break;
        }
    }
    Ok((status, reader))
}

fn send(host: &str, port: &str, origin: &str, payload: &str) -> Result<(), String> {
    let (status, reader) = upgrade(connect(host, port, false)?, host, port, origin)?;
    if !status.contains(" 101 ") {
        return Err(status);
    }
    let mut tls = reader.into_inner();
    tls.write_all(&masked_text_frame(payload.as_bytes(), mask()))
        .map_err(|e| e.to_string())?;
    // Whatever comes back is not asserted on: the caller judges the agent's log.
    let _ = tls.read(&mut [0u8; 8192]);
    Ok(())
}

/// A client frame must be masked (RFC 6455 §5.3), or the agent closes the connection instead of
/// parsing it. Not a secret here: only the agent under test reads it.
fn mask() -> [u8; 4] {
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(std::process::id().into());
    let bytes = hasher.finish().to_le_bytes();
    [bytes[0], bytes[1], bytes[2], bytes[3]]
}

fn masked_text_frame(body: &[u8], mask: [u8; 4]) -> Vec<u8> {
    let mut frame = vec![0x81];
    match body.len() {
        n if n < 126 => frame.push(0x80 | n as u8),
        n if n < 1 << 16 => {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(n as u16).to_be_bytes());
        }
        n => {
            frame.push(0x80 | 127);
            frame.extend_from_slice(&(n as u64).to_be_bytes());
        }
    }
    frame.extend_from_slice(&mask);
    frame.extend(body.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
    frame
}

fn cert_pem(host: &str, port: &str) -> Result<String, String> {
    let tls = connect(host, port, false)?;
    let leaf = tls
        .conn
        .peer_certificates()
        .and_then(|chain| chain.first())
        .ok_or("the agent presented no certificate")?;
    Ok(pem(leaf.as_ref()))
}

fn pem(der: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::new();
    for chunk in der.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                encoded.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                encoded.push('=');
            }
        }
    }
    let mut out = String::from("-----BEGIN CERTIFICATE-----\n");
    for line in encoded.as_bytes().chunks(64) {
        out.push_str(std::str::from_utf8(line).expect("base64 is ASCII"));
        out.push('\n');
    }
    out.push_str("-----END CERTIFICATE-----\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_frame_is_masked_with_its_length() {
        let frame = masked_text_frame(b"hi", [1, 2, 3, 4]);
        assert_eq!(frame, vec![0x81, 0x82, 1, 2, 3, 4, b'h' ^ 1, b'i' ^ 2]);
        let long = masked_text_frame(&[0u8; 300], [0; 4]);
        assert_eq!(&long[..4], &[0x81, 0x80 | 126, 1, 44]);
    }

    #[test]
    fn pem_is_base64_in_64_column_lines() {
        assert_eq!(
            pem(b"Man"),
            "-----BEGIN CERTIFICATE-----\nTWFu\n-----END CERTIFICATE-----\n"
        );
        assert!(pem(b"Ma").contains("\nTWE=\n"));
        assert!(pem(b"M").contains("\nTQ==\n"));
        assert!(pem(&[0u8; 100]).lines().all(|l| l.len() <= 64));
    }
}
