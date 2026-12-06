#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

#[test]
fn runs_english_auction_with_instant_outbid_refund_and_atomic_split_settlement() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(10_000);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let creator = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    let sac_admin = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(sac_admin).address();
    let sac = StellarAssetClient::new(&env, &token_id);
    sac.mint(&alice, &100_0000000);
    sac.mint(&bob, &100_0000000);
    let token = TokenClient::new(&env, &token_id);

    let contract_id = env.register(Ink402EnglishAuction, (&admin, &treasury, 200u32));
    let client = Ink402EnglishAuctionClient::new(&env, &contract_id);

    let slug = String::from_str(&env, "breaking-news-photo-1of1");
    client.create_auction(
        &admin,
        &creator,
        &token_id,
        &slug,
        &10_000_000, // 1.00 USDC reserve
        &2_500_000,  // 0.25 USDC min increment
        &10_060,     // 60 seconds
    );

    // Alice bids 1.00 USDC
    let s1 = client.place_bid(&alice, &slug, &10_000_000);
    assert_eq!(s1.highest_bid, 10_000_000);
    assert_eq!(s1.highest_bidder, Some(alice.clone()));
    assert_eq!(token.balance(&alice), 99_0000000);

    // Bob tries 1.10 USDC (below 1.25 min increment) -> rejected!
    assert_eq!(
        client.try_place_bid(&bob, &slug, &11_000_000),
        Err(Ok(AuctionError::BidTooLow))
    );

    // Bob bids 1.50 USDC -> Alice is INSTANTLY refunded 1.00 USDC in the same tx!
    let s2 = client.place_bid(&bob, &slug, &15_000_000);
    assert_eq!(s2.highest_bid, 15_000_000);
    assert_eq!(s2.highest_bidder, Some(bob.clone()));
    assert_eq!(s2.bid_count, 2);
    assert_eq!(token.balance(&alice), 100_0000000); // Full instant refund!
    assert_eq!(token.balance(&bob), 98_5000000);

    // Cannot settle before end_timestamp
    assert_eq!(client.try_settle(&slug), Err(Ok(AuctionError::AuctionNotEnded)));

    // Advance past 60s -> settle splits 1.50 USDC into 1.47 Creator + 0.03 Treasury (2%)
    env.ledger().set_timestamp(10_061);
    let settled = client.settle(&slug);
    assert_eq!(settled.winner, Some(bob.clone()));
    assert_eq!(settled.winning_bid, 15_000_000);
    assert_eq!(settled.creator_amount, 14_700_000);
    assert_eq!(settled.fee_amount, 300_000);
    assert_eq!(token.balance(&creator), 14_700_000);
    assert_eq!(token.balance(&treasury), 300_000);
}

#[test]
fn admin_cancel_and_refund_returns_escrowed_bid_and_blocks_further_bids_or_settle() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(20_000);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let creator = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    let sac_admin = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(sac_admin).address();
    let sac = StellarAssetClient::new(&env, &token_id);
    sac.mint(&alice, &100_0000000);
    sac.mint(&bob, &100_0000000);
    let token = TokenClient::new(&env, &token_id);

    let contract_id = env.register(Ink402EnglishAuction, (&admin, &treasury, 200u32));
    let client = Ink402EnglishAuctionClient::new(&env, &contract_id);

    let slug = String::from_str(&env, "takedown-photo-1of1");
    client.create_auction(
        &admin,
        &creator,
        &token_id,
        &slug,
        &10_000_000,
        &2_500_000,
        &20_120,
    );

    client.place_bid(&alice, &slug, &10_000_000);
    client.place_bid(&bob, &slug, &15_000_000);
    assert_eq!(token.balance(&bob), 98_5000000);
    assert_eq!(token.balance(&contract_id), 15_000_000);

    // Non-admin cannot cancel
    let intruder = Address::generate(&env);
    assert_eq!(
        client.try_admin_cancel_and_refund(&intruder, &slug),
        Err(Ok(AuctionError::Unauthorized))
    );
    assert_eq!(token.balance(&contract_id), 15_000_000);

    // Admin cancels -> Bob receives 100% atomic refund, contract holds 0
    let cancelled = client.admin_cancel_and_refund(&admin, &slug);
    assert_eq!(cancelled.refunded_bidder, Some(bob.clone()));
    assert_eq!(cancelled.refunded_amount, 15_000_000);
    assert_eq!(token.balance(&bob), 100_0000000);
    assert_eq!(token.balance(&contract_id), 0);

    // Further bids, settlement, or double-cancel are all rejected
    assert_eq!(
        client.try_place_bid(&alice, &slug, &20_000_000),
        Err(Ok(AuctionError::AuctionAlreadySettled))
    );
    env.ledger().set_timestamp(20_125);
    assert_eq!(
        client.try_settle(&slug),
        Err(Ok(AuctionError::AuctionAlreadySettled))
    );
    assert_eq!(
        client.try_admin_cancel_and_refund(&admin, &slug),
        Err(Ok(AuctionError::AuctionAlreadySettled))
    );
}
