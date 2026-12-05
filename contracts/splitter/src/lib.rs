#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env, String,
};

/// Hardcoded on-chain anti-greed ceiling: 500 bps = 5.00% maximum platform fee.
/// Neither the admin nor any parameter update can ever exceed this ceiling.
pub const MAX_FEE_BPS: u32 = 500;
const BPS_DENOMINATOR: i128 = 10_000;

/// Keep instance storage alive (~30–60 days in ledgers at ~5s/ledger).
const INSTANCE_TTL_THRESHOLD: u32 = 518_400;
const INSTANCE_TTL_BUMP: u32 = 1_036_800;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum SplitterError {
    FeeTooHigh = 1,
    InvalidAmount = 2,
    InvalidTip = 3,
    Overflow = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Treasury,
    FeeBps,
    TotalVolume,
    TotalPayments,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SplitterConfig {
    pub admin: Address,
    pub treasury: Address,
    pub fee_bps: u32,
    pub max_fee_bps: u32,
    pub total_volume: i128,
    pub total_payments: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SplitResult {
    pub creator_amount: i128,
    pub fee_amount: i128,
    pub total_paid: i128,
    pub fee_bps: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentSplit {
    #[topic]
    pub buyer: Address,
    #[topic]
    pub creator: Address,
    pub token: Address,
    pub item_slug: String,
    pub amount: i128,
    pub tip: i128,
    pub creator_amount: i128,
    pub fee_amount: i128,
    pub fee_bps: u32,
}

#[contract]
pub struct Ink402Splitter;

fn compute_split(amount: i128, tip: i128, fee_bps: u32) -> Result<SplitResult, SplitterError> {
    if amount <= 0 {
        return Err(SplitterError::InvalidAmount);
    }
    if tip < 0 {
        return Err(SplitterError::InvalidTip);
    }

    // Platform fee applies strictly to base `amount`; 100% of any fan `tip` goes to the creator.
    let fee_amount = amount
        .checked_mul(fee_bps as i128)
        .ok_or(SplitterError::Overflow)?
        / BPS_DENOMINATOR;
    let creator_base = amount
        .checked_sub(fee_amount)
        .ok_or(SplitterError::Overflow)?;
    let creator_amount = creator_base
        .checked_add(tip)
        .ok_or(SplitterError::Overflow)?;
    let total_paid = amount.checked_add(tip).ok_or(SplitterError::Overflow)?;

    Ok(SplitResult {
        creator_amount,
        fee_amount,
        total_paid,
        fee_bps,
    })
}

#[contractimpl]
impl Ink402Splitter {
    /// Initialize the non-custodial splitter with an admin, treasury, and fee in basis points.
    pub fn __constructor(env: Env, admin: Address, treasury: Address, fee_bps: u32) {
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, SplitterError::FeeTooHigh);
        }

        let storage = env.storage().instance();
        storage.set(&DataKey::Admin, &admin);
        storage.set(&DataKey::Treasury, &treasury);
        storage.set(&DataKey::FeeBps, &fee_bps);
        storage.set(&DataKey::TotalVolume, &0i128);
        storage.set(&DataKey::TotalPayments, &0u64);
        storage.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
    }

    /// Atomically split an x402 payment between `creator` and the `ink402` treasury in one tx.
    /// The contract never holds custody of funds: transfers go directly from `buyer`.
    pub fn pay(
        env: Env,
        buyer: Address,
        creator: Address,
        token: Address,
        amount: i128,
        tip: i128,
        item_slug: String,
    ) -> Result<SplitResult, SplitterError> {
        buyer.require_auth();

        let storage = env.storage().instance();
        let treasury: Address = storage.get(&DataKey::Treasury).unwrap();
        let fee_bps: u32 = storage.get(&DataKey::FeeBps).unwrap();

        let split = compute_split(amount, tip, fee_bps)?;

        let token_client = token::Client::new(&env, &token);
        if split.creator_amount > 0 {
            token_client.transfer(&buyer, &creator, &split.creator_amount);
        }
        if split.fee_amount > 0 {
            token_client.transfer(&buyer, &treasury, &split.fee_amount);
        }

        let prev_volume: i128 = storage.get(&DataKey::TotalVolume).unwrap_or(0);
        let prev_payments: u64 = storage.get(&DataKey::TotalPayments).unwrap_or(0);
        let next_volume = prev_volume
            .checked_add(split.total_paid)
            .ok_or(SplitterError::Overflow)?;
        let next_payments = prev_payments
            .checked_add(1)
            .ok_or(SplitterError::Overflow)?;

        storage.set(&DataKey::TotalVolume, &next_volume);
        storage.set(&DataKey::TotalPayments, &next_payments);
        storage.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);

        PaymentSplit {
            buyer,
            creator,
            token,
            item_slug,
            amount,
            tip,
            creator_amount: split.creator_amount,
            fee_amount: split.fee_amount,
            fee_bps,
        }
        .publish(&env);

        Ok(split)
    }

    /// Pure read-only helper to preview exact creator/treasury split for a given amount + tip.
    pub fn preview_split(env: Env, amount: i128, tip: i128) -> Result<SplitResult, SplitterError> {
        let fee_bps: u32 = env.storage().instance().get(&DataKey::FeeBps).unwrap();
        compute_split(amount, tip, fee_bps)
    }

    /// Return current splitter configuration, hard ceiling, and cumulative volume stats.
    pub fn get_config(env: Env) -> SplitterConfig {
        let storage = env.storage().instance();
        SplitterConfig {
            admin: storage.get(&DataKey::Admin).unwrap(),
            treasury: storage.get(&DataKey::Treasury).unwrap(),
            fee_bps: storage.get(&DataKey::FeeBps).unwrap(),
            max_fee_bps: MAX_FEE_BPS,
            total_volume: storage.get(&DataKey::TotalVolume).unwrap_or(0),
            total_payments: storage.get(&DataKey::TotalPayments).unwrap_or(0),
        }
    }

    /// Admin-only fee update (strictly bounded by `MAX_FEE_BPS` = 500 bps / 5.00%).
    pub fn set_fee_bps(env: Env, new_fee_bps: u32) -> Result<(), SplitterError> {
        let storage = env.storage().instance();
        let admin: Address = storage.get(&DataKey::Admin).unwrap();
        admin.require_auth();

        if new_fee_bps > MAX_FEE_BPS {
            return Err(SplitterError::FeeTooHigh);
        }

        storage.set(&DataKey::FeeBps, &new_fee_bps);
        storage.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
        Ok(())
    }

    /// Admin-only treasury address rotation.
    pub fn set_treasury(env: Env, new_treasury: Address) {
        let storage = env.storage().instance();
        let admin: Address = storage.get(&DataKey::Admin).unwrap();
        admin.require_auth();

        storage.set(&DataKey::Treasury, &new_treasury);
        storage.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
    }
}

#[cfg(test)]
mod test;
