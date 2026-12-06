#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env, String,
};

const INSTANCE_TTL_THRESHOLD: u32 = 518_400;
const INSTANCE_TTL_BUMP: u32 = 1_036_800;
const BPS_DENOMINATOR: i128 = 10_000;
pub const MAX_FEE_BPS: u32 = 500;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AuctionError {
    FeeTooHigh = 1,
    InvalidParams = 2,
    AuctionAlreadyExists = 3,
    AuctionNotFound = 4,
    AuctionEnded = 5,
    AuctionNotEnded = 6,
    AuctionAlreadySettled = 7,
    BidTooLow = 8,
    Overflow = 9,
    Unauthorized = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Treasury,
    FeeBps,
    Auction(String),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionState {
    pub creator: Address,
    pub token: Address,
    pub item_slug: String,
    pub reserve_price: i128,
    pub min_increment: i128,
    pub highest_bidder: Option<Address>,
    pub highest_bid: i128,
    pub bid_count: u32,
    pub end_timestamp: u64,
    pub settled: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionSettleResult {
    pub winner: Option<Address>,
    pub winning_bid: i128,
    pub creator_amount: i128,
    pub fee_amount: i128,
    pub fee_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionCancelResult {
    pub refunded_bidder: Option<Address>,
    pub refunded_amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionCancelled {
    pub item_slug: String,
    pub refunded_bidder: Option<Address>,
    pub refunded_amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BidPlaced {
    #[topic]
    pub bidder: Address,
    pub item_slug: String,
    pub amount: i128,
    pub refunded_bidder: Option<Address>,
    pub refunded_amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionSettled {
    pub item_slug: String,
    pub winner: Option<Address>,
    pub winning_bid: i128,
    pub creator_amount: i128,
    pub fee_amount: i128,
}

#[contract]
pub struct Ink402EnglishAuction;

#[contractimpl]
impl Ink402EnglishAuction {
    pub fn __constructor(env: Env, admin: Address, treasury: Address, fee_bps: u32) {
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, AuctionError::FeeTooHigh);
        }
        let storage = env.storage().instance();
        storage.set(&DataKey::Admin, &admin);
        storage.set(&DataKey::Treasury, &treasury);
        storage.set(&DataKey::FeeBps, &fee_bps);
        storage.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
    }

    /// Register a new 1-of-1 exclusive English auction for `item_slug`.
    pub fn create_auction(
        env: Env,
        admin: Address,
        creator: Address,
        token: Address,
        item_slug: String,
        reserve_price: i128,
        min_increment: i128,
        end_timestamp: u64,
    ) -> Result<AuctionState, AuctionError> {
        admin.require_auth();
        let stored_admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        if admin != stored_admin {
            return Err(AuctionError::InvalidParams);
        }
        if reserve_price <= 0 || min_increment <= 0 || end_timestamp <= env.ledger().timestamp() {
            return Err(AuctionError::InvalidParams);
        }

        let key = DataKey::Auction(item_slug.clone());
        if env.storage().persistent().has(&key) {
            return Err(AuctionError::AuctionAlreadyExists);
        }

        let state = AuctionState {
            creator,
            token,
            item_slug,
            reserve_price,
            min_increment,
            highest_bidder: None,
            highest_bid: 0,
            bid_count: 0,
            end_timestamp,
            settled: false,
        };

        env.storage().persistent().set(&key, &state);
        env.storage()
            .persistent()
            .extend_ttl(&key, INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);

        Ok(state)
    }

    /// Place an escalating USDC bid. Locks `amount` in escrow and INSTANTLY refunds
    /// the previous highest bidder in the same atomic transaction!
    pub fn place_bid(
        env: Env,
        bidder: Address,
        item_slug: String,
        amount: i128,
    ) -> Result<AuctionState, AuctionError> {
        bidder.require_auth();

        let key = DataKey::Auction(item_slug.clone());
        let mut state: AuctionState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(AuctionError::AuctionNotFound)?;

        if state.settled {
            return Err(AuctionError::AuctionAlreadySettled);
        }
        if env.ledger().timestamp() >= state.end_timestamp {
            return Err(AuctionError::AuctionEnded);
        }

        let min_required = if state.highest_bidder.is_some() {
            state
                .highest_bid
                .checked_add(state.min_increment)
                .ok_or(AuctionError::Overflow)?
        } else {
            state.reserve_price
        };

        if amount < min_required {
            return Err(AuctionError::BidTooLow);
        }

        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &state.token);

        // Lock new bid in escrow
        token_client.transfer(&bidder, &contract_addr, &amount);

        // Instantly refund outbid previous leader in the same atomic tx
        let prev_bidder = state.highest_bidder.clone();
        let prev_bid = state.highest_bid;
        if let Some(ref prev) = prev_bidder {
            if prev_bid > 0 {
                token_client.transfer(&contract_addr, prev, &prev_bid);
            }
        }

        state.highest_bidder = Some(bidder.clone());
        state.highest_bid = amount;
        state.bid_count = state.bid_count.saturating_add(1);

        env.storage().persistent().set(&key, &state);
        env.storage()
            .persistent()
            .extend_ttl(&key, INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);

        BidPlaced {
            bidder,
            item_slug,
            amount,
            refunded_bidder: prev_bidder,
            refunded_amount: prev_bid,
        }
        .publish(&env);

        Ok(state)
    }

    /// Permissionless settlement once `end_timestamp` is reached: atomically splits
    /// winning bid between Creator and Treasury and locks winner ownership on-chain.
    pub fn settle(env: Env, item_slug: String) -> Result<AuctionSettleResult, AuctionError> {
        let key = DataKey::Auction(item_slug.clone());
        let mut state: AuctionState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(AuctionError::AuctionNotFound)?;

        if state.settled {
            return Err(AuctionError::AuctionAlreadySettled);
        }
        if env.ledger().timestamp() < state.end_timestamp {
            return Err(AuctionError::AuctionNotEnded);
        }

        state.settled = true;

        let storage = env.storage().instance();
        let treasury: Address = storage.get(&DataKey::Treasury).unwrap();
        let fee_bps: u32 = storage.get(&DataKey::FeeBps).unwrap();

        let mut creator_amount = 0i128;
        let mut fee_amount = 0i128;

        if state.highest_bidder.is_some() && state.highest_bid > 0 {
            fee_amount = state
                .highest_bid
                .checked_mul(fee_bps as i128)
                .ok_or(AuctionError::Overflow)?
                / BPS_DENOMINATOR;
            creator_amount = state
                .highest_bid
                .checked_sub(fee_amount)
                .ok_or(AuctionError::Overflow)?;

            let contract_addr = env.current_contract_address();
            let token_client = token::Client::new(&env, &state.token);
            if creator_amount > 0 {
                token_client.transfer(&contract_addr, &state.creator, &creator_amount);
            }
            if fee_amount > 0 {
                token_client.transfer(&contract_addr, &treasury, &fee_amount);
            }
        }

        env.storage().persistent().set(&key, &state);
        env.storage()
            .persistent()
            .extend_ttl(&key, INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);

        AuctionSettled {
            item_slug,
            winner: state.highest_bidder.clone(),
            winning_bid: state.highest_bid,
            creator_amount,
            fee_amount,
        }
        .publish(&env);

        Ok(AuctionSettleResult {
            winner: state.highest_bidder,
            winning_bid: state.highest_bid,
            creator_amount,
            fee_amount,
            fee_bps,
        })
    }

    /// Compliance / moderation safety hatch: allows the contract admin to cancel an
    /// unsettled auction at any time and atomically refund 100% of the escrowed highest bid.
    pub fn admin_cancel_and_refund(
        env: Env,
        admin: Address,
        item_slug: String,
    ) -> Result<AuctionCancelResult, AuctionError> {
        admin.require_auth();
        let stored_admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        if admin != stored_admin {
            return Err(AuctionError::Unauthorized);
        }

        let key = DataKey::Auction(item_slug.clone());
        let mut state: AuctionState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(AuctionError::AuctionNotFound)?;

        if state.settled {
            return Err(AuctionError::AuctionAlreadySettled);
        }

        let refunded_bidder = state.highest_bidder.take();
        let refunded_amount = state.highest_bid;

        if let Some(ref bidder) = refunded_bidder {
            if refunded_amount > 0 {
                let contract_addr = env.current_contract_address();
                let token_client = token::Client::new(&env, &state.token);
                token_client.transfer(&contract_addr, bidder, &refunded_amount);
            }
        }

        state.highest_bid = 0;
        state.settled = true;

        env.storage().persistent().set(&key, &state);
        env.storage()
            .persistent()
            .extend_ttl(&key, INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);

        AuctionCancelled {
            item_slug,
            refunded_bidder: refunded_bidder.clone(),
            refunded_amount,
        }
        .publish(&env);

        Ok(AuctionCancelResult {
            refunded_bidder,
            refunded_amount,
        })
    }

    pub fn get_auction(env: Env, item_slug: String) -> Option<AuctionState> {
        env.storage().persistent().get(&DataKey::Auction(item_slug))
    }
}

#[cfg(test)]
mod test;
