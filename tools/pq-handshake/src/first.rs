//! What the agent does with a connection: its first message, or why there is none.

use std::io::Read;

/// Reads one server frame after an upgrade answered with `status`. `Ok` is the agent's first
/// message; `Err` is the refusal: the HTTP status, a close frame's code, or a stream that ended.
pub fn first_message(status: &str, stream: &mut impl Read) -> Result<(), String> {
    if !status.contains(" 101 ") {
        return Err(status.to_string());
    }
    let mut head = [0u8; 2];
    stream.read_exact(&mut head).map_err(ended)?;
    let size = match head[1] & 127 {
        126 => u64::from(u16::from_be_bytes(bytes(stream)?)),
        127 => u64::from_be_bytes(bytes(stream)?),
        n => u64::from(n),
    };
    match head[0] & 15 {
        8 if size >= 2 => Err(format!("close {}", u16::from_be_bytes(bytes(stream)?))),
        8 => Err("close without a code".into()),
        1 | 2 if size > 0 => bytes::<1>(stream).map(|_| ()),
        other => Err(format!("a frame of kind {other} with {size} bytes")),
    }
}

fn bytes<const N: usize>(stream: &mut impl Read) -> Result<[u8; N], String> {
    let mut read = [0u8; N];
    stream.read_exact(&mut read).map_err(ended)?;
    Ok(read)
}

fn ended(why: std::io::Error) -> String {
    format!("the connection ended before a message: {}", why.kind())
}

#[cfg(test)]
mod tests {
    use super::*;

    const UPGRADED: &str = "HTTP/1.1 101 Switching Protocols";

    fn told(status: &str, frame: &[u8]) -> Result<(), String> {
        first_message(status, &mut &frame[..])
    }

    #[test]
    fn a_message_is_the_only_thing_that_counts_as_served() {
        assert_eq!(told(UPGRADED, &[0x81, 2, b'h', b'i']), Ok(()));
        assert_eq!(told(UPGRADED, &[0x82, 126, 0, 200, 9]), Ok(()));
        assert!(told(UPGRADED, &[0x89, 0]).is_err());
        assert!(told(UPGRADED, &[0x81, 5]).is_err());
    }

    #[test]
    fn a_refusal_says_which_one_it_is() {
        let code = 4410u16.to_be_bytes();
        let close = [0x88, 2, code[0], code[1]];
        assert_eq!(told(UPGRADED, &close), Err("close 4410".into()));
        let forbidden = "HTTP/1.1 403 Forbidden";
        assert_eq!(told(forbidden, &[0x81, 1, 0]), Err(forbidden.into()));
        assert!(told(UPGRADED, &[])
            .unwrap_err()
            .starts_with("the connection ended"));
    }
}
