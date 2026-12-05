#![cfg(test)]

extern crate std;

use super::*;
use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature, SigningKey};
use soroban_sdk::{auth::Context, crypto::Hash, Address, Bytes, BytesN, Env, Vec};

fn build_webauthn_sig(
    env: &Env,
    signing_key: &SigningKey,
    payload: &Hash<32>,
    flags: u8,
) -> WebAuthnSigData {
    let mut auth_data = [0u8; 37];
    auth_data[32] = flags; // bit 0 = User Present (UP)
    let authenticator_data = Bytes::from_slice(env, &auth_data);

    let challenge_b64 = encode_base64url_32(&payload.to_array());
    let mut client_json = std::vec::Vec::new();
    client_json.extend_from_slice(b"{\"type\":\"webauthn.get\",\"challenge\":\"");
    client_json.extend_from_slice(&challenge_b64);
    client_json.extend_from_slice(b"\",\"origin\":\"http://localhost:5173\"}");
    let client_data_json = Bytes::from_slice(env, &client_json);

    let client_data_hash = env.crypto().sha256(&client_data_json);
    let mut signed_data = authenticator_data.clone();
    signed_data.extend_from_array(&client_data_hash.to_array());
    let message_hash = env.crypto().sha256(&signed_data);

    let raw_sig: Signature = signing_key
        .sign_prehash(&message_hash.to_array())
        .expect("p256 prehash sign");
    let normalized = raw_sig.normalize_s().unwrap_or(raw_sig);
    let sig_bytes: [u8; 64] = normalized.to_bytes().into();

    WebAuthnSigData {
        signature: BytesN::from_array(env, &sig_bytes),
        authenticator_data,
        client_data_json,
    }
}

fn setup_account(env: &Env) -> (SigningKey, Address) {
    let secret = [0x42u8; 32];
    let signing_key = SigningKey::from_bytes(&secret.into()).expect("valid p256 secret");
    let verifying_key = signing_key.verifying_key();
    let encoded_point = verifying_key.to_encoded_point(false);
    let mut pub_bytes = [0u8; 65];
    pub_bytes.copy_from_slice(encoded_point.as_bytes());

    let public_key = BytesN::from_array(env, &pub_bytes);
    let credential_id = Bytes::from_slice(env, b"cred-test-001");
    let contract_id = env.register(PasskeyAccount, (public_key, credential_id));

    (signing_key, contract_id)
}

#[test]
fn verifies_valid_webauthn_secp256r1_signature() {
    let env = Env::default();
    let (signing_key, contract_id) = setup_account(&env);

    let payload = env.crypto().sha256(&Bytes::from_slice(&env, b"auth-entry-1"));
    let sig = build_webauthn_sig(&env, &signing_key, &payload, 0x05); // UP + UV
    let contexts = Vec::<Context>::new(&env);

    let res = env.as_contract(&contract_id, || {
        PasskeyAccount::__check_auth(env.clone(), payload, sig, contexts)
    });
    assert_eq!(res, Ok(()));
}

#[test]
fn rejects_missing_user_present_flag() {
    let env = Env::default();
    let (signing_key, contract_id) = setup_account(&env);

    let payload = env.crypto().sha256(&Bytes::from_slice(&env, b"auth-entry-1"));
    let sig = build_webauthn_sig(&env, &signing_key, &payload, 0x00); // UP = 0
    let contexts = Vec::<Context>::new(&env);

    let res = env.as_contract(&contract_id, || {
        PasskeyAccount::__check_auth(env.clone(), payload, sig, contexts)
    });
    assert_eq!(res, Err(AccountError::UserNotPresent));
}

#[test]
fn rejects_mismatched_challenge_payload() {
    let env = Env::default();
    let (signing_key, contract_id) = setup_account(&env);

    let signed_payload = env.crypto().sha256(&Bytes::from_slice(&env, b"auth-entry-a"));
    let other_payload = env.crypto().sha256(&Bytes::from_slice(&env, b"auth-entry-b"));
    let sig = build_webauthn_sig(&env, &signing_key, &signed_payload, 0x05);
    let contexts = Vec::<Context>::new(&env);

    let res = env.as_contract(&contract_id, || {
        PasskeyAccount::__check_auth(env.clone(), other_payload, sig, contexts)
    });
    assert_eq!(res, Err(AccountError::ChallengeMismatch));
}
