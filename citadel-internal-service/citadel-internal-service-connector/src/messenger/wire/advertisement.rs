//! The capability advertisement: eight bytes after an Ack or Poll frame.
//!
//! Layout: magic (2) | version (1) | feature flags (1) | codec-id set (u32 LE).
//! The codec set has one bit per `Codec` wire id, so a peer advertises every
//! codec it can decode -- a new codec needs no layout change, only a bit.
//!
//! Version 2 appends one field, `expired_through` (u64 LE): on a Poll, the
//! sender expired every id at or below it toward the receiver. It is sent only
//! while such an expiry is outstanding; otherwise the trailer is version 1,
//! byte for byte. A version-1 reader reads the first eight bytes of a
//! version-2 trailer and ignores the rest, as it was written to.
//!
//! Every Ack and Poll carries one. It goes after the bincode frame:
//! `bincode2::deserialize_from` stops at the end of the value, so what is left
//! is exactly the trailer.

use intersession_layer_messaging::PeerCapabilities;

/// Marks the trailer as ours rather than stray bytes.
const MAGIC: [u8; 2] = [0xC1, 0x7A];
/// Bumped only if the layout after it changes; later versions may append.
const VERSION: u8 = 1;
/// Version 1 plus `expired_through`.
const VERSION_SKIP: u8 = 2;
const V1_LEN: usize = 8;
const V2_LEN: usize = 16;

pub(super) fn append(
    frame: &mut Vec<u8>,
    capabilities: PeerCapabilities,
    expired_through: Option<u64>,
) {
    frame.extend_from_slice(&MAGIC);
    frame.push(if expired_through.is_some() {
        VERSION_SKIP
    } else {
        VERSION
    });
    frame.push(capabilities.flags_to_wire());
    frame.extend_from_slice(&capabilities.codecs().to_wire().to_le_bytes());
    if let Some(through) = expired_through {
        frame.extend_from_slice(&through.to_le_bytes());
    }
}

/// What a control frame's trailer says.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Trailer {
    pub(super) capabilities: PeerCapabilities,
    pub(super) expired_through: Option<u64>,
}

/// What the bytes after a control frame say about its sender, or why they
/// say nothing: a missing or unrecognised trailer is refused, never read as a
/// peer that offers less.
pub(super) fn read(trailer: &[u8]) -> Result<Trailer, String> {
    match trailer {
        // Later versions may append; what versions 1 and 2 define is read as is.
        [m0, m1, version, flags, c0, c1, c2, c3, rest @ ..]
            if [*m0, *m1] == MAGIC && *version >= VERSION =>
        {
            let capabilities =
                PeerCapabilities::from_wire(*flags, u32::from_le_bytes([*c0, *c1, *c2, *c3]));
            let expired_through = if *version >= VERSION_SKIP {
                let bytes: [u8; V2_LEN - V1_LEN] = rest
                    .get(..V2_LEN - V1_LEN)
                    .and_then(|b| b.try_into().ok())
                    .ok_or_else(|| {
                        format!("a version {version} trailer is missing its expiry field")
                    })?;
                Some(u64::from_le_bytes(bytes))
            } else {
                None
            };
            Ok(Trailer {
                capabilities,
                expired_through,
            })
        }
        [] => Err("no capability advertisement".to_string()),
        other => Err(format!(
            "{} bytes after it are not a capability advertisement",
            other.len()
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use intersession_layer_messaging::compression::{Codec, CodecSet};

    #[test]
    fn the_codec_set_round_trips_including_reserved_ids() {
        let advertised = PeerCapabilities::new(true, CodecSet::of(&[Codec::Rill, Codec::Deflate]));
        let mut trailer = Vec::new();
        append(&mut trailer, advertised, None);
        assert_eq!(trailer.len(), V1_LEN);
        assert_eq!(read(&trailer).map(|t| t.capabilities), Ok(advertised));
    }

    #[test]
    fn a_later_version_is_read_for_the_fields_it_shares() {
        let advertised = PeerCapabilities::new(false, CodecSet::of(&[Codec::Brotli]));
        let mut trailer = Vec::new();
        append(&mut trailer, advertised, Some(41));
        trailer[2] = VERSION_SKIP + 1;
        trailer.extend_from_slice(&[0xaa, 0xbb]);
        assert_eq!(
            read(&trailer),
            Ok(Trailer {
                capabilities: advertised,
                expired_through: Some(41)
            })
        );
    }

    #[test]
    fn a_missing_truncated_or_foreign_trailer_is_refused() {
        let mut trailer = Vec::new();
        append(
            &mut trailer,
            PeerCapabilities::new(true, CodecSet::of(&[Codec::Brotli])),
            Some(9),
        );
        assert!(read(&[]).is_err());
        assert!(read(&trailer[..7]).is_err());
        assert!(read(&[0u8; 8]).is_err());
        assert!(
            read(&trailer[..V2_LEN - 1]).is_err(),
            "a version 2 trailer without its expiry field must be refused"
        );
    }

    /// A version-1 reader -- every agent before this one -- must still read a
    /// version-2 trailer's advertisement. That reader matched the first eight
    /// bytes with `version >= 1` and ignored the rest; this replays it.
    #[test]
    fn a_skip_trailer_reads_as_its_advertisement_to_a_version_one_reader() {
        fn v1_read(trailer: &[u8]) -> Option<PeerCapabilities> {
            match trailer {
                [m0, m1, version, flags, c0, c1, c2, c3, ..]
                    if [*m0, *m1] == MAGIC && *version >= 1 =>
                {
                    Some(PeerCapabilities::from_wire(
                        *flags,
                        u32::from_le_bytes([*c0, *c1, *c2, *c3]),
                    ))
                }
                _ => None,
            }
        }
        let advertised = PeerCapabilities::new(true, CodecSet::of(&[Codec::Deflate]));
        let mut trailer = Vec::new();
        append(&mut trailer, advertised, Some(u64::MAX - 1));
        assert_eq!(trailer.len(), V2_LEN);
        assert_eq!(v1_read(&trailer), Some(advertised));
        assert_eq!(
            read(&trailer).map(|t| t.expired_through),
            Ok(Some(u64::MAX - 1))
        );
    }
}
