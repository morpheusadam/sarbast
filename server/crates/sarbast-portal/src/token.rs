//! The address of a customer page: the workspace (22 characters) and a secret (32 characters,
//! 186 random bits). Only the secret's hash is stored, so a copy of the database opens nothing.

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// A new secret half: 24 bytes of operating-system randomness (from two v4 uuids).
pub fn secret() -> String {
    let mut bytes = [0u8; 24];
    bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    // bytes 6 and 8 of a v4 uuid are partly fixed: the last 8 bytes skip them in the second one
    let more = Uuid::new_v4();
    let more = more.as_bytes();
    bytes[16..22].copy_from_slice(&more[..6]);
    bytes[22..].copy_from_slice(&more[14..]);
    B64.encode(bytes)
}

pub fn join(tenant: Uuid, secret: &str) -> String {
    format!("{}{secret}", B64.encode(tenant.as_bytes()))
}

/// The workspace and the secret of an address; `None` for anything else.
pub fn split(token: &str) -> Option<(Uuid, &str)> {
    if token.len() != 54 || !token.is_ascii() {
        return None;
    }
    let (t, secret) = token.split_at(22);
    let tenant = Uuid::from_slice(&B64.decode(t).ok()?).ok()?;
    Some((tenant, secret))
}

pub fn hash(secret: &str) -> String {
    Sha256::digest(secret.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_shape() {
        let t = Uuid::new_v4();
        let s = secret();
        assert_eq!(s.len(), 32);
        assert_ne!(s, secret());
        let token = join(t, &s);
        assert_eq!(split(&token), Some((t, s.as_str())));
        assert_eq!(split("abc"), None);
        assert_eq!(split(&"é".repeat(27)), None);
        assert_eq!(hash(&s).len(), 64);
    }
}
