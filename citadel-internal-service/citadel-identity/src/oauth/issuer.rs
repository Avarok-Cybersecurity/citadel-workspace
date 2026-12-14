//! The key an outside app verifies ID tokens with (contract §1): the issuer's own signed key
//! document, whose canonical domain is the issuer exactly. A former domain still serves the
//! document to sign-in clients, but never names an issuer.

use crate::{parse_well_known, CanonicalDomain, WellKnownCitadel, WellKnownError};

/// Parses and verifies the `WELL_KNOWN_PATH` document fetched from `issuer`, refusing one whose
/// canonical domain is not `issuer` itself. The whole document, so a pin check needs no re-parse.
pub fn issuer_document(
    json: &[u8],
    issuer: &CanonicalDomain,
) -> Result<WellKnownCitadel, WellKnownError> {
    let doc = parse_well_known(json, issuer)?;
    if doc.canonical_domain != *issuer {
        return Err(WellKnownError::NotThisServer {
            fetched_from: issuer.to_string(),
        });
    }
    Ok(doc)
}
