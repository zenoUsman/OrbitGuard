#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, BytesN, Env,
    Vec,
};

/// Errors emitted by OrbitGuard policy enforcement.
/// Each error maps directly to a security invariant shown in the Attack Lab UI.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    LeaseNotFound = 4,
    LeaseFrozen = 5,
    LeasePaused = 6,
    LeaseExpired = 7,
    GlobalFrozen = 8,
    MerchantNotAllowed = 9,
    ExceedsUnitPriceCap = 10,
    ExceedsLeaseBudget = 11,
    PriceSpikeTrip = 12,
    VelocityTrip = 13,
    NonceAlreadyUsed = 14,
    QuoteExpired = 15,
    InvalidAmount = 16,
    InvalidLeaseParams = 17,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LeaseStatus {
    Active = 0,
    Paused = 1,
    Frozen = 2,
}

/// Task-scoped Intent Lease granted to an AI agent.
/// Instead of a blanket daily allowance, a lease expires automatically,
/// caps both total budget and unit price, and binds to approved merchants.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IntentLease {
    pub id: u64,
    pub label: BytesN<32>,
    pub agent: Address,
    pub asset: Address,
    pub total_budget: i128,
    pub spent: i128,
    pub unit_price_cap: i128,
    pub reference_price: i128,
    pub max_spike_bps: u32,
    pub expires_at: u64,
    pub cooldown_secs: u64,
    pub max_txs_in_window: u32,
    pub window_secs: u64,
    pub window_start: u64,
    pub window_count: u32,
    pub last_payment_at: u64,
    pub status: LeaseStatus,
    pub allowed_merchants: Vec<Address>,
}

/// Configuration struct passed to `create_lease` (keeps ABI under Soroban's 10-param cap).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LeaseConfig {
    pub label: BytesN<32>,
    pub agent: Address,
    pub asset: Address,
    pub total_budget: i128,
    pub unit_price_cap: i128,
    pub reference_price: i128,
    pub max_spike_bps: u32,
    pub ttl_secs: u64,
    pub cooldown_secs: u64,
    pub max_txs_in_window: u32,
    pub window_secs: u64,
    pub allowed_merchants: Vec<Address>,
}

/// Structured HTTP x402 payment quote committed before settlement.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct X402Quote {
    pub merchant: Address,
    pub asset: Address,
    pub amount: i128,
    pub resource_hash: BytesN<32>,
    pub nonce: BytesN<32>,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PaymentOutcome {
    Settled(BytesN<32>),
    PausedPriceSpike,
    PausedVelocity,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Owner,
    GlobalFrozen,
    LeaseCounter,
    Lease(u64),
    UsedNonce(BytesN<32>),
}

const BPS_DENOM: i128 = 10_000;

#[contract]
pub struct OrbitGuardContract;

#[contractimpl]
impl OrbitGuardContract {
    /// Initialize the vault with the human owner address.
    pub fn init(env: Env, owner: Address) -> Result<(), GuardError> {
        if env.storage().instance().has(&DataKey::Owner) {
            return Err(GuardError::AlreadyInitialized);
        }
        owner.require_auth();
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::GlobalFrozen, &false);
        env.storage().instance().set(&DataKey::LeaseCounter, &0u64);
        Ok(())
    }

    /// Mint a new task-scoped Intent Lease for an AI agent.
    pub fn create_lease(env: Env, config: LeaseConfig) -> Result<u64, GuardError> {
        let owner = Self::require_owner(&env)?;
        owner.require_auth();

        if config.total_budget <= 0
            || config.unit_price_cap <= 0
            || config.reference_price <= 0
            || config.unit_price_cap > config.total_budget
            || config.ttl_secs == 0
            || config.allowed_merchants.is_empty()
        {
            return Err(GuardError::InvalidLeaseParams);
        }

        let mut counter: u64 = env
            .storage()
            .instance()
            .get(&DataKey::LeaseCounter)
            .unwrap_or(0);
        counter += 1;

        let now = env.ledger().timestamp();
        let agent = config.agent.clone();
        let total_budget = config.total_budget;
        let lease = IntentLease {
            id: counter,
            label: config.label,
            agent: config.agent,
            asset: config.asset,
            total_budget: config.total_budget,
            spent: 0,
            unit_price_cap: config.unit_price_cap,
            reference_price: config.reference_price,
            max_spike_bps: config.max_spike_bps,
            expires_at: now + config.ttl_secs,
            cooldown_secs: config.cooldown_secs,
            max_txs_in_window: config.max_txs_in_window,
            window_secs: config.window_secs,
            window_start: now,
            window_count: 0,
            last_payment_at: 0,
            status: LeaseStatus::Active,
            allowed_merchants: config.allowed_merchants,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Lease(counter), &lease);
        env.storage()
            .instance()
            .set(&DataKey::LeaseCounter, &counter);

        env.events().publish(
            (symbol_short!("lease"), symbol_short!("created")),
            (counter, agent, total_budget),
        );

        Ok(counter)
    }

    /// Execute an x402 payment under a task-scoped Intent Lease.
    /// Enforces: global freeze, lease status, expiry, replay nonce, merchant allowlist,
    /// quote expiry, unit price cap, total budget, price-spike circuit breaker, and velocity limit.
    /// Returns `Ok(PaymentOutcome)` on policy decisions that persist state changes
    /// (such as auto-pausing the lease on a price-spike or burst trip) so Soroban
    /// does not roll back the pause state!
    pub fn execute_payment(
        env: Env,
        lease_id: u64,
        quote: X402Quote,
    ) -> Result<PaymentOutcome, GuardError> {
        let global_frozen: bool = env
            .storage()
            .instance()
            .get(&DataKey::GlobalFrozen)
            .unwrap_or(false);
        if global_frozen {
            return Err(GuardError::GlobalFrozen);
        }

        let mut lease: IntentLease = env
            .storage()
            .persistent()
            .get(&DataKey::Lease(lease_id))
            .ok_or(GuardError::LeaseNotFound)?;

        lease.agent.require_auth();

        if lease.status == LeaseStatus::Frozen {
            return Err(GuardError::LeaseFrozen);
        }
        if lease.status == LeaseStatus::Paused {
            return Err(GuardError::LeasePaused);
        }

        let now = env.ledger().timestamp();
        if now >= lease.expires_at {
            return Err(GuardError::LeaseExpired);
        }
        if now >= quote.expires_at {
            return Err(GuardError::QuoteExpired);
        }
        if quote.amount <= 0 || quote.asset != lease.asset {
            return Err(GuardError::InvalidAmount);
        }

        // Replay protection via on-chain nonce registry.
        if env
            .storage()
            .persistent()
            .has(&DataKey::UsedNonce(quote.nonce.clone()))
        {
            return Err(GuardError::NonceAlreadyUsed);
        }

        // Verify merchant allowlist.
        if !lease.allowed_merchants.contains(&quote.merchant) {
            return Err(GuardError::MerchantNotAllowed);
        }

        // Price-spike circuit breaker: persist Paused state and emit event without reverting.
        let max_allowed_spike =
            lease.reference_price * (BPS_DENOM + lease.max_spike_bps as i128) / BPS_DENOM;
        if quote.amount > max_allowed_spike {
            lease.status = LeaseStatus::Paused;
            env.storage()
                .persistent()
                .set(&DataKey::Lease(lease_id), &lease);
            env.events().publish(
                (symbol_short!("lease"), symbol_short!("paused")),
                (lease_id, symbol_short!("spike"), quote.amount),
            );
            return Ok(PaymentOutcome::PausedPriceSpike);
        }

        // Absolute per-call cap.
        if quote.amount > lease.unit_price_cap {
            return Err(GuardError::ExceedsUnitPriceCap);
        }

        // Total task budget check.
        if lease.spent + quote.amount > lease.total_budget {
            return Err(GuardError::ExceedsLeaseBudget);
        }

        // Velocity / burst circuit breaker.
        if lease.window_secs > 0 && lease.max_txs_in_window > 0 {
            if now - lease.window_start >= lease.window_secs {
                lease.window_start = now;
                lease.window_count = 0;
            }
            if lease.window_count >= lease.max_txs_in_window {
                lease.status = LeaseStatus::Paused;
                env.storage()
                    .persistent()
                    .set(&DataKey::Lease(lease_id), &lease);
                env.events().publish(
                    (symbol_short!("lease"), symbol_short!("paused")),
                    (lease_id, symbol_short!("burst"), lease.window_count),
                );
                return Ok(PaymentOutcome::PausedVelocity);
            }
            if lease.cooldown_secs > 0
                && lease.last_payment_at > 0
                && now - lease.last_payment_at < lease.cooldown_secs
            {
                return Err(GuardError::VelocityTrip);
            }
        }

        // Settle token transfer directly from the OrbitGuard vault contract to merchant.
        let token_client = token::Client::new(&env, &lease.asset);
        token_client.transfer(&env.current_contract_address(), &quote.merchant, &quote.amount);

        // Commit nonce & updated lease counters.
        env.storage()
            .persistent()
            .set(&DataKey::UsedNonce(quote.nonce.clone()), &true);
        lease.spent += quote.amount;
        lease.window_count += 1;
        lease.last_payment_at = now;
        env.storage()
            .persistent()
            .set(&DataKey::Lease(lease_id), &lease);

        env.events().publish(
            (symbol_short!("pay"), symbol_short!("ok")),
            (
                lease_id,
                quote.merchant,
                quote.amount,
                quote.resource_hash.clone(),
            ),
        );

        Ok(PaymentOutcome::Settled(quote.resource_hash))
    }

    /// Resume a paused lease (owner only). Frozen leases cannot be resumed.
    pub fn resume_lease(env: Env, lease_id: u64) -> Result<(), GuardError> {
        let owner = Self::require_owner(&env)?;
        owner.require_auth();
        let mut lease: IntentLease = env
            .storage()
            .persistent()
            .get(&DataKey::Lease(lease_id))
            .ok_or(GuardError::LeaseNotFound)?;
        if lease.status == LeaseStatus::Frozen {
            return Err(GuardError::LeaseFrozen);
        }
        lease.status = LeaseStatus::Active;
        lease.window_count = 0;
        lease.window_start = env.ledger().timestamp();
        env.storage()
            .persistent()
            .set(&DataKey::Lease(lease_id), &lease);
        env.events()
            .publish((symbol_short!("lease"), symbol_short!("resumed")), lease_id);
        Ok(())
    }

    /// Permanently freeze a single lease (owner only).
    pub fn freeze_lease(env: Env, lease_id: u64) -> Result<(), GuardError> {
        let owner = Self::require_owner(&env)?;
        owner.require_auth();
        let mut lease: IntentLease = env
            .storage()
            .persistent()
            .get(&DataKey::Lease(lease_id))
            .ok_or(GuardError::LeaseNotFound)?;
        lease.status = LeaseStatus::Frozen;
        env.storage()
            .persistent()
            .set(&DataKey::Lease(lease_id), &lease);
        env.events()
            .publish((symbol_short!("lease"), symbol_short!("frozen")), lease_id);
        Ok(())
    }

    /// Withdraw an amount of `asset` held by the vault back to the owner (or `to`).
    pub fn withdraw(
        env: Env,
        asset: Address,
        to: Address,
        amount: i128,
    ) -> Result<(), GuardError> {
        let owner = Self::require_owner(&env)?;
        owner.require_auth();
        if amount <= 0 {
            return Err(GuardError::InvalidAmount);
        }
        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&env.current_contract_address(), &to, &amount);
        env.events()
            .publish((symbol_short!("vault"), symbol_short!("withdraw")), (to, amount));
        Ok(())
    }

    /// Close the vault: permanently freeze spending globally and sweep remaining balance.
    pub fn close_vault(env: Env, asset: Address, to: Address) -> Result<i128, GuardError> {
        let owner = Self::require_owner(&env)?;
        owner.require_auth();

        env.storage()
            .instance()
            .set(&DataKey::GlobalFrozen, &true);

        let token_client = token::Client::new(&env, &asset);
        let remaining = token_client.balance(&env.current_contract_address());
        if remaining > 0 {
            token_client.transfer(&env.current_contract_address(), &to, &remaining);
        }

        env.events()
            .publish((symbol_short!("vault"), symbol_short!("closed")), (to, remaining));
        Ok(remaining)
    }

    /// One-click Emergency Kill Switch across all leases (owner only).
    pub fn set_global_freeze(env: Env, frozen: bool) -> Result<(), GuardError> {
        let owner = Self::require_owner(&env)?;
        owner.require_auth();
        env.storage()
            .instance()
            .set(&DataKey::GlobalFrozen, &frozen);
        env.events()
            .publish((symbol_short!("vault"), symbol_short!("freeze")), frozen);
        Ok(())
    }

    pub fn get_lease(env: Env, lease_id: u64) -> Result<IntentLease, GuardError> {
        env.storage()
            .persistent()
            .get(&DataKey::Lease(lease_id))
            .ok_or(GuardError::LeaseNotFound)
    }

    pub fn is_global_frozen(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::GlobalFrozen)
            .unwrap_or(false)
    }

    pub fn is_nonce_used(env: Env, nonce: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::UsedNonce(nonce))
    }

    fn require_owner(env: &Env) -> Result<Address, GuardError> {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(GuardError::NotInitialized)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, Ledger},
        token::{Client as TokenClient, StellarAssetClient},
        Env, Vec,
    };

    fn setup() -> (
        Env,
        OrbitGuardContractClient<'static>,
        Address,
        Address,
        Address,
        Address,
        Address,
    ) {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| li.timestamp = 1_700_000_000);

        let owner = Address::generate(&env);
        let agent = Address::generate(&env);
        let merchant = Address::generate(&env);
        let rogue = Address::generate(&env);

        let token_admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(token_admin);
        let asset = sac.address();

        let contract_id = env.register(OrbitGuardContract, ());
        let client = OrbitGuardContractClient::new(&env, &contract_id);
        client.init(&owner);

        // Fund the OrbitGuard vault contract with 100.0000000 USDC (7 decimals).
        StellarAssetClient::new(&env, &asset).mint(&contract_id, &1_000_000_000);

        let client_static: OrbitGuardContractClient<'static> =
            unsafe { core::mem::transmute(client) };
        (env, client_static, owner, agent, merchant, rogue, asset)
    }

    fn quote(
        env: &Env,
        merchant: Address,
        asset: Address,
        amount: i128,
        nonce_byte: u8,
        expires_at: u64,
    ) -> X402Quote {
        X402Quote {
            merchant,
            asset,
            amount,
            resource_hash: BytesN::from_array(env, &[7u8; 32]),
            nonce: BytesN::from_array(env, &[nonce_byte; 32]),
            expires_at,
        }
    }

    #[test]
    fn allows_valid_payment_and_blocks_replay() {
        let (env, client, _owner, agent, merchant, _rogue, asset) = setup();
        let mut merchants = Vec::new(&env);
        merchants.push_back(merchant.clone());

        let lease_id = client.create_lease(&LeaseConfig {
            label: BytesN::from_array(&env, &[1u8; 32]),
            agent,
            asset: asset.clone(),
            total_budget: 20_000_000, // $2.00
            unit_price_cap: 5_000_000, // $0.50 cap
            reference_price: 1_000_000, // $0.10 ref price
            max_spike_bps: 10_000, // 100% spike tolerance ($0.20 max before trip)
            ttl_secs: 1800,
            cooldown_secs: 0,
            max_txs_in_window: 5,
            window_secs: 60,
            allowed_merchants: merchants,
        });

        let q = quote(&env, merchant.clone(), asset.clone(), 1_000_000, 1, 1_700_000_600);
        client.execute_payment(&lease_id, &q);

        assert_eq!(TokenClient::new(&env, &asset).balance(&merchant), 1_000_000);
        assert!(client.is_nonce_used(&BytesN::from_array(&env, &[1u8; 32])));

        // Replay must fail.
        let res = client.try_execute_payment(&lease_id, &q);
        assert_eq!(res, Err(Ok(GuardError::NonceAlreadyUsed)));
    }

    #[test]
    fn blocks_rogue_merchant() {
        let (env, client, _owner, agent, merchant, rogue, asset) = setup();
        let mut merchants = Vec::new(&env);
        merchants.push_back(merchant);

        let lease_id = client.create_lease(&LeaseConfig {
            label: BytesN::from_array(&env, &[2u8; 32]),
            agent,
            asset: asset.clone(),
            total_budget: 20_000_000,
            unit_price_cap: 5_000_000,
            reference_price: 1_000_000,
            max_spike_bps: 10_000,
            ttl_secs: 1800,
            cooldown_secs: 0,
            max_txs_in_window: 5,
            window_secs: 60,
            allowed_merchants: merchants,
        });

        let q = quote(&env, rogue, asset, 1_000_000, 2, 1_700_000_600);
        let res = client.try_execute_payment(&lease_id, &q);
        assert_eq!(res, Err(Ok(GuardError::MerchantNotAllowed)));
    }

    #[test]
    fn price_spike_trips_and_budget_enforced() {
        let (env, client, _owner, agent, merchant, _rogue, asset) = setup();
        let mut merchants = Vec::new(&env);
        merchants.push_back(merchant.clone());

        let lease_id = client.create_lease(&LeaseConfig {
            label: BytesN::from_array(&env, &[3u8; 32]),
            agent,
            asset: asset.clone(),
            total_budget: 2_500_000, // $0.25 total
            unit_price_cap: 2_500_000,
            reference_price: 1_000_000, // $0.10 ref
            max_spike_bps: 5_000, // +50% max => $0.15 ceiling before PriceSpikeTrip
            ttl_secs: 1800,
            cooldown_secs: 0,
            max_txs_in_window: 5,
            window_secs: 60,
            allowed_merchants: merchants,
        });

        let spike = quote(&env, merchant, asset, 2_000_000, 3, 1_700_000_600);
        let res = client.execute_payment(&lease_id, &spike);
        assert_eq!(res, PaymentOutcome::PausedPriceSpike);

        // Confirm the Paused state persisted on-chain!
        let updated = client.get_lease(&lease_id);
        assert_eq!(updated.status, LeaseStatus::Paused);
    }

    #[test]
    fn owner_can_withdraw_and_close_vault() {
        let (env, client, owner, _agent, _merchant, _rogue, asset) = setup();
        let token_client = TokenClient::new(&env, &asset);

        // Partial withdraw of 25.0000000 units.
        client.withdraw(&asset, &owner, &250_000_000);
        assert_eq!(token_client.balance(&owner), 250_000_000);

        // Close vault freezes globally and sweeps remaining 75.0000000 units.
        let swept = client.close_vault(&asset, &owner);
        assert_eq!(swept, 750_000_000);
        assert_eq!(token_client.balance(&owner), 1_000_000_000);
        assert!(client.is_global_frozen());
    }
}
