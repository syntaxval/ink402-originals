#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

fn setup_test<'a>() -> (
    Env,
    Ink402SplitterClient<'a>,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let creator = Address::generate(&env);
    let buyer = Address::generate(&env);

    // Deploy a test Stellar Asset Contract (7 decimals, matching USDC SAC)
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = sac.address();
    let sac_admin = StellarAssetClient::new(&env, &token_id);
    sac_admin.mint(&buyer, &100_0000000); // 100.0000000 USDC

    // Deploy Ink402Splitter with 200 bps (2.00%) fee
    let contract_id = env.register(Ink402Splitter, (&admin, &treasury, 200u32));
    let client = Ink402SplitterClient::new(&env, &contract_id);

    (env, client, admin, treasury, creator, buyer, token_id)
}

#[test]
fn splits_payment_atomically_between_creator_and_treasury() {
    let (env, client, _admin, treasury, creator, buyer, token_id) = setup_test();
    let token = TokenClient::new(&env, &token_id);

    // 0.50 USDC = 5_000_000 atomic units (7 decimals)
    let amount = 5_000_000i128;
    let slug = String::from_str(&env, "matterhorn-alpenglow-4k");
    let res = client.pay(&buyer, &creator, &token_id, &amount, &0, &slug);

    // 2.00% of 0.50 = 0.01 USDC (100_000); creator gets 0.49 USDC (4_900_000)
    assert_eq!(res.fee_bps, 200);
    assert_eq!(res.fee_amount, 100_000);
    assert_eq!(res.creator_amount, 4_900_000);
    assert_eq!(res.total_paid, 5_000_000);

    assert_eq!(token.balance(&creator), 4_900_000);
    assert_eq!(token.balance(&treasury), 100_000);
    assert_eq!(token.balance(&buyer), 99_5000000);

    let cfg = client.get_config();
    assert_eq!(cfg.total_volume, 5_000_000);
    assert_eq!(cfg.total_payments, 1);
    assert_eq!(cfg.max_fee_bps, MAX_FEE_BPS);
}

#[test]
fn fan_tips_go_100_percent_to_creator_with_zero_platform_cut() {
    let (env, client, _admin, treasury, creator, buyer, token_id) = setup_test();
    let token = TokenClient::new(&env, &token_id);

    // 0.10 USDC base + 1.00 USDC tip
    let amount = 1_000_000i128;
    let tip = 10_000_000i128;
    let slug = String::from_str(&env, "banana-cake-recipe");
    let res = client.pay(&buyer, &creator, &token_id, &amount, &tip, &slug);

    // 2.00% fee only on 0.10 USDC (= 0.002 USDC = 20_000)
    assert_eq!(res.fee_amount, 20_000);
    assert_eq!(res.creator_amount, 980_000 + 10_000_000);
    assert_eq!(res.total_paid, 11_000_000);

    assert_eq!(token.balance(&creator), 10_980_000);
    assert_eq!(token.balance(&treasury), 20_000);
}

#[test]
fn enforces_hardcoded_anti_greed_fee_ceiling() {
    let (_env, client, _admin, _treasury, _creator, _buyer, _token_id) = setup_test();

    // Lowering fee (anti-greed volume scaling) succeeds
    client.set_fee_bps(&50); // 0.50%
    assert_eq!(client.get_config().fee_bps, 50);

    // Max ceiling (5.00%) succeeds
    client.set_fee_bps(&MAX_FEE_BPS);
    assert_eq!(client.get_config().fee_bps, MAX_FEE_BPS);

    // Exceeding 5.00% is strictly rejected by contract code
    let err = client.try_set_fee_bps(&(MAX_FEE_BPS + 1));
    assert_eq!(err, Err(Ok(SplitterError::FeeTooHigh)));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn rejects_constructor_fee_above_ceiling() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    env.register(Ink402Splitter, (&admin, &treasury, MAX_FEE_BPS + 1));
}

#[test]
fn rejects_non_positive_amount_and_negative_tip() {
    let (env, client, _admin, _treasury, creator, buyer, token_id) = setup_test();
    let slug = String::from_str(&env, "test-item");

    assert_eq!(
        client.try_pay(&buyer, &creator, &token_id, &0, &0, &slug),
        Err(Ok(SplitterError::InvalidAmount))
    );
    assert_eq!(
        client.try_pay(&buyer, &creator, &token_id, &1_000_000, &-1, &slug),
        Err(Ok(SplitterError::InvalidTip))
    );
}

#[test]
fn allows_zero_fee_mode_and_preview_split() {
    let (env, client, _admin, treasury, creator, buyer, token_id) = setup_test();
    let token = TokenClient::new(&env, &token_id);

    client.set_fee_bps(&0);
    let preview = client.preview_split(&5_000_000, &0);
    assert_eq!(preview.fee_amount, 0);
    assert_eq!(preview.creator_amount, 5_000_000);

    let slug = String::from_str(&env, "zero-fee-item");
    let res = client.pay(&buyer, &creator, &token_id, &5_000_000, &0, &slug);
    assert_eq!(res.fee_amount, 0);
    assert_eq!(token.balance(&creator), 5_000_000);
    assert_eq!(token.balance(&treasury), 0);
}
