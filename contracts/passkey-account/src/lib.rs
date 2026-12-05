#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    panic_with_error, Bytes, BytesN, Env, Vec,
};

const INSTANCE_TTL_THRESHOLD: u32 = 518_400;
const INSTANCE_TTL_BUMP: u32 = 1_036_800;

const BASE64URL_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AccountError {
    InvalidPublicKey = 1,
    InvalidAuthenticatorData = 2,
    UserNotPresent = 3,
    ChallengeMismatch = 4,
    ClientDataTooLarge = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    PublicKey,
    CredentialId,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WebAuthnSigData {
    /// Low-S normalized 64-byte raw secp256r1 signature (r || s).
    pub signature: BytesN<64>,
    /// Raw WebAuthn authenticatorData bytes (>= 37 bytes).
    pub authenticator_data: Bytes,
    /// Raw UTF-8 WebAuthn clientDataJSON bytes.
    pub client_data_json: Bytes,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PasskeyAccountInfo {
    pub public_key: BytesN<65>,
    pub credential_id: Bytes,
}

/// Encode a 32-byte Soroban signature payload into 43 unpadded base64url ASCII bytes.
fn encode_base64url_32(input: &[u8; 32]) -> [u8; 43] {
    let mut out = [0u8; 43];
    let mut i = 0;
    let mut o = 0;
    while i < 30 {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8) | (input[i + 2] as u32);
        out[o] = BASE64URL_ALPHABET[((n >> 18) & 0x3f) as usize];
        out[o + 1] = BASE64URL_ALPHABET[((n >> 12) & 0x3f) as usize];
        out[o + 2] = BASE64URL_ALPHABET[((n >> 6) & 0x3f) as usize];
        out[o + 3] = BASE64URL_ALPHABET[(n & 0x3f) as usize];
        i += 3;
        o += 4;
    }
    // Remaining 2 bytes (indices 30, 31) -> 3 base64url chars
    let n = ((input[30] as u32) << 16) | ((input[31] as u32) << 8);
    out[40] = BASE64URL_ALPHABET[((n >> 18) & 0x3f) as usize];
    out[41] = BASE64URL_ALPHABET[((n >> 12) & 0x3f) as usize];
    out[42] = BASE64URL_ALPHABET[((n >> 6) & 0x3f) as usize];
    out
}

fn bytes_contains(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.len() > haystack.len() {
        return false;
    }
    let mut i = 0;
    let limit = haystack.len() - needle.len();
    while i <= limit {
        let mut matched = true;
        let mut j = 0;
        while j < needle.len() {
            if haystack[i + j] != needle[j] {
                matched = false;
                break;
            }
            j += 1;
        }
        if matched {
            return true;
        }
        i += 1;
    }
    false
}

#[contract]
pub struct PasskeyAccount;

#[contractimpl]
impl PasskeyAccount {
    /// Initialize smart account with a 65-byte uncompressed secp256r1 WebAuthn public key (0x04||x||y).
    pub fn __constructor(env: Env, public_key: BytesN<65>, credential_id: Bytes) {
        if public_key.get(0) != Some(0x04) {
            panic_with_error!(&env, AccountError::InvalidPublicKey);
        }

        let storage = env.storage().instance();
        storage.set(&DataKey::PublicKey, &public_key);
        storage.set(&DataKey::CredentialId, &credential_id);
        storage.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
    }

    /// Return stored secp256r1 public key and WebAuthn credential ID.
    pub fn get_info(env: Env) -> PasskeyAccountInfo {
        let storage = env.storage().instance();
        PasskeyAccountInfo {
            public_key: storage.get(&DataKey::PublicKey).unwrap(),
            credential_id: storage.get(&DataKey::CredentialId).unwrap(),
        }
    }
}

#[contractimpl]
impl CustomAccountInterface for PasskeyAccount {
    type Signature = WebAuthnSigData;
    type Error = AccountError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: WebAuthnSigData,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), AccountError> {
        // 1. Validate WebAuthn authenticatorData length & User Present (UP) flag (bit 0 at byte 32)
        if signature.authenticator_data.len() < 37 {
            return Err(AccountError::InvalidAuthenticatorData);
        }
        let flags = signature
            .authenticator_data
            .get(32)
            .ok_or(AccountError::InvalidAuthenticatorData)?;
        if (flags & 0x01) == 0 {
            return Err(AccountError::UserNotPresent);
        }

        // 2. Verify clientDataJSON binds this exact Soroban signature_payload as base64url challenge
        let client_len = signature.client_data_json.len() as usize;
        if client_len > 1024 {
            return Err(AccountError::ClientDataTooLarge);
        }
        let mut client_buf = [0u8; 1024];
        signature
            .client_data_json
            .copy_into_slice(&mut client_buf[..client_len]);

        let payload_bytes = signature_payload.to_array();
        let challenge_b64 = encode_base64url_32(&payload_bytes);

        // Expect `"challenge":"<43-char-b64url>"` (13 prefix + 43 challenge + 1 closing quote = 57 bytes)
        let mut expected = [0u8; 57];
        expected[..13].copy_from_slice(b"\"challenge\":\"");
        expected[13..56].copy_from_slice(&challenge_b64);
        expected[56] = b'"';

        if !bytes_contains(&client_buf[..client_len], &expected) {
            return Err(AccountError::ChallengeMismatch);
        }

        // 3. Verify secp256r1 signature over sha256(authenticator_data || sha256(client_data_json))
        let client_data_hash = env.crypto().sha256(&signature.client_data_json);
        let mut signed_data = signature.authenticator_data.clone();
        signed_data.extend_from_array(&client_data_hash.to_array());
        let message_hash = env.crypto().sha256(&signed_data);

        let storage = env.storage().instance();
        let public_key: BytesN<65> = storage.get(&DataKey::PublicKey).unwrap();
        env.crypto()
            .secp256r1_verify(&public_key, &message_hash, &signature.signature);

        storage.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
        Ok(())
    }
}

#[cfg(test)]
mod test;
