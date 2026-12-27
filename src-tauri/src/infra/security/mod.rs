pub mod secret_vault;
pub mod tab_secrets;

use rand_core::{OsRng, RngCore};
use zeroize::Zeroizing;

pub use secret_vault::SecretVault;
pub use tab_secrets::{TabSecretKind, TabSecretStore};

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn hex_encode_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn random_hex_token(bytes_len: usize) -> String {
    let mut raw = Zeroizing::new(vec![0u8; bytes_len]);
    OsRng.fill_bytes(&mut raw);
    hex_encode_lower(&raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_hex_and_compares_in_constant_time() {
        assert_eq!(hex_encode_lower(&[0x00, 0x5a, 0xff]), "005aff");
        assert!(constant_time_eq(b"secret123", b"secret123"));
        assert!(!constant_time_eq(b"secret123", b"secret124"));
        assert!(!constant_time_eq(b"short", b"longer"));
        assert_eq!(random_hex_token(16).len(), 32);
    }
}
