#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

fn setup<'a>() -> (
    Env,
    Ink402BudgetVaultClient<'a>,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(1000);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let creator = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    StellarAssetClient::new(&env, &token_id).mint(&owner, &100_0000000);

    let vault_id = env.register(Ink402BudgetVault, (&admin, &treasury, 200u32));
    let client = Ink402BudgetVaultClient::new(&env, &vault_id);

    (env, client, treasury, owner, agent, creator, token_id)
}

#[test]
fn agent_spends_within_caps_and_escalates_above_per_tx_cap() {
    let (env, client, treasury, owner, agent, creator, token_id) = setup();
    let token = TokenClient::new(&env, &token_id);

    // Approve 5.00 USDC total cap, 0.60 USDC per-tx cap, valid until ledger 2000
    client.create_budget(
        &owner,
        &owner,
        &agent,
        &token_id,
        &50_000_000,
        &6_000_000,
        &2000,
    );

    // 0.50 USDC purchase succeeds autonomously!
    let res = client.spend(
        &agent,
        &creator,
        &5_000_000,
        &0,
        &String::from_str(&env, "matterhorn-photo"),
    );
    assert_eq!(res.creator_amount, 4_900_000);
    assert_eq!(res.fee_amount, 100_000);
    assert_eq!(res.remaining_budget, 45_000_000);
    assert_eq!(token.balance(&creator), 4_900_000);
    assert_eq!(token.balance(&treasury), 100_000);

    // 1.00 USDC purchase exceeds 0.60 USDC per-tx cap -> must escalate to Ledger!
    let err = client.try_spend(
        &agent,
        &creator,
        &10_000_000,
        &0,
        &String::from_str(&env, "stellar-dex-feed"),
    );
    assert_eq!(err, Err(Ok(VaultError::ExceedsPerTxCap)));
}

#[test]
fn enforces_expiry_and_allows_owner_revocation_refund() {
    let (env, client, _treasury, owner, agent, creator, token_id) = setup();
    let token = TokenClient::new(&env, &token_id);

    client.create_budget(
        &owner,
        &owner,
        &agent,
        &token_id,
        &20_000_000,
        &10_000_000,
        &1500,
    );

    // Advance past expiry -> rejected
    env.ledger().set_sequence_number(1501);
    let expired = client.try_spend(
        &agent,
        &creator,
        &1_000_000,
        &0,
        &String::from_str(&env, "banana-cake"),
    );
    assert_eq!(expired, Err(Ok(VaultError::BudgetExpired)));

    // Owner revokes and recovers full 2.00 USDC refund
    let refunded = client.revoke_budget(&agent);
    assert_eq!(refunded, 20_000_000);
    assert_eq!(token.balance(&owner), 100_0000000);
}
