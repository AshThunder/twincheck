#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

fn setup_token<'a>(env: &'a Env, admin: &Address) -> (Address, StellarAssetClient<'a>, TokenClient<'a>) {
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let addr = sac.address();
    (
        addr.clone(),
        StellarAssetClient::new(env, &addr),
        TokenClient::new(env, &addr),
    )
}

/// Generate a second Address whose StrKey shares at least `min_prefix` leading
/// chars and `min_suffix` trailing chars with `target` (used in unit tests).
fn find_test_lookalike(env: &Env, target: &Address, min_prefix: u32, min_suffix: u32) -> Address {
    let t_str = target.to_string();
    let t_len = t_str.len() as usize;
    let mut t_buf = [0u8; 64];
    t_str.copy_into_slice(&mut t_buf[..t_len]);

    loop {
        let candidate = Address::generate(env);
        if candidate == *target {
            continue;
        }
        let c_str = candidate.to_string();
        let c_len = c_str.len() as usize;
        if c_len != t_len {
            continue;
        }
        let mut c_buf = [0u8; 64];
        c_str.copy_into_slice(&mut c_buf[..c_len]);
        let (p, s) = TwinCheckGuard::count_edge_matches(&c_buf[..c_len], &t_buf[..t_len]);
        if p >= min_prefix && s >= min_suffix {
            return candidate;
        }
    }
}

#[test]
fn register_list_and_remove_trusted_payees() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let owner = Address::generate(&env);
    let ada = Address::generate(&env);
    let kemi = Address::generate(&env);

    assert_eq!(
        client.register_trusted(&owner, &ada, &String::from_str(&env, "Ada Studio")),
        1
    );
    assert_eq!(
        client.register_trusted(&owner, &kemi, &String::from_str(&env, "Kemi Cloud")),
        2
    );

    let list = client.get_trusted(&owner);
    assert_eq!(list.len(), 2);
    assert_eq!(list.get(0).unwrap().address, ada);
    assert_eq!(list.get(1).unwrap().address, kemi);

    // Duplicate registration rejected
    let dup = client.try_register_trusted(&owner, &ada, &String::from_str(&env, "Ada again"));
    assert_eq!(dup, Err(Ok(GuardError::AlreadyTrusted)));

    // Self registration rejected
    let self_reg = client.try_register_trusted(&owner, &owner, &String::from_str(&env, "Me"));
    assert_eq!(self_reg, Err(Ok(GuardError::SelfNotAllowed)));

    // Remove works
    assert_eq!(client.remove_trusted(&owner, &ada), 1);
    assert_eq!(client.get_trusted(&owner).len(), 1);
}

#[test]
fn count_edge_matches_exact_bytes() {
    let a = b"GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    let b = b"GAAZ99999999999999999999999999999999999999999999999CCWN7";
    assert_eq!(TwinCheckGuard::count_edge_matches(a, b), (4, 5));

    let c = b"GBBB1111111111111111111111111111111111111111111111111111";
    assert_eq!(TwinCheckGuard::count_edge_matches(a, c), (1, 0));
}

#[test]
fn guarded_send_blocks_lookalike_and_allows_trusted_payee() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let (token_id, sac, token) = setup_token(&env, &admin);

    let victim = Address::generate(&env);
    let ada = Address::generate(&env);
    sac.mint(&victim, &10_000_000);

    // Use (2, 2) in unit test so random testutils address search finishes in milliseconds.
    client.set_thresholds(&victim, &2, &2);
    client.register_trusted(&victim, &ada, &String::from_str(&env, "Ada Studio"));

    let poisoned = find_test_lookalike(&env, &ada, 2, 2);

    // 1. Read-only check flags the poisoned address
    let alert = client
        .check_recipient(&victim, &poisoned)
        .expect("should flag look-alike");
    assert_eq!(alert.matched_trusted, ada);
    assert!(alert.prefix_match >= 2);
    assert!(alert.suffix_match >= 2);

    // 2. Real trusted payee is NOT flagged
    assert_eq!(client.check_recipient(&victim, &ada), None);

    // 3. guarded_send to poisoned address is REFUSED on-chain; zero balance moves
    let refused = client.try_guarded_send(&victim, &token_id, &poisoned, &2_500_000, &false);
    assert_eq!(refused, Err(Ok(GuardError::LookalikeBlocked)));
    assert_eq!(token.balance(&victim), 10_000_000);
    assert_eq!(token.balance(&poisoned), 0);

    // 4. record_blocked_attempt logs verified evidence on-chain
    let logged = client.record_blocked_attempt(&victim, &poisoned, &2_500_000);
    assert_eq!(logged.poisoned, poisoned);
    assert_eq!(logged.matched_trusted, ada);
    assert_eq!(client.get_total_blocked(), 1);
    assert_eq!(client.get_blocked_attempts(&victim).len(), 1);

    // 5. guarded_send to the REAL trusted payee succeeds atomically
    client.guarded_send(&victim, &token_id, &ada, &2_500_000, &false);
    assert_eq!(token.balance(&victim), 7_500_000);
    assert_eq!(token.balance(&ada), 2_500_000);
}

#[test]
fn explicit_override_allows_lookalike_when_user_insists() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let (token_id, sac, token) = setup_token(&env, &admin);

    let victim = Address::generate(&env);
    let ada = Address::generate(&env);
    sac.mint(&victim, &5_000_000);

    client.set_thresholds(&victim, &2, &2);
    client.register_trusted(&victim, &ada, &String::from_str(&env, "Ada Studio"));
    let poisoned = find_test_lookalike(&env, &ada, 2, 2);

    // Explicit override (allow_lookalike = true) lets transfer through
    client.guarded_send(&victim, &token_id, &poisoned, &1_000_000, &true);
    assert_eq!(token.balance(&poisoned), 1_000_000);
    assert_eq!(token.balance(&victim), 4_000_000);
}

#[test]
fn record_blocked_attempt_rejects_non_lookalike() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let victim = Address::generate(&env);
    let ada = Address::generate(&env);
    client.register_trusted(&victim, &ada, &String::from_str(&env, "Ada Studio"));

    // Real trusted address cannot be logged as poisoned
    let res = client.try_record_blocked_attempt(&victim, &ada, &1_000_000);
    assert_eq!(res, Err(Ok(GuardError::NotALookalike)));
}

#[test]
fn invalid_inputs_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let victim = Address::generate(&env);
    let ada = Address::generate(&env);
    let token = Address::generate(&env);

    assert_eq!(
        client.try_register_trusted(&victim, &ada, &String::from_str(&env, "")),
        Err(Ok(GuardError::InvalidLabel))
    );
    assert_eq!(
        client.try_set_thresholds(&victim, &1, &3),
        Err(Ok(GuardError::InvalidThreshold))
    );
    assert_eq!(
        client.try_guarded_send(&victim, &token, &ada, &0, &false),
        Err(Ok(GuardError::InvalidAmount))
    );
    assert_eq!(
        client.try_guarded_send(&victim, &token, &victim, &100, &false),
        Err(Ok(GuardError::SelfNotAllowed))
    );
}

#[test]
fn unrelated_new_address_transfers_without_warning() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let (token_id, sac, token) = setup_token(&env, &admin);

    let victim = Address::generate(&env);
    let ada = Address::generate(&env);
    sac.mint(&victim, &5_000_000);

    // Default strict (3, 3) thresholds: a random new address won't match
    client.register_trusted(&victim, &ada, &String::from_str(&env, "Ada Studio"));

    let mut unrelated = Address::generate(&env);
    while client.check_recipient(&victim, &unrelated).is_some() || unrelated == ada || unrelated == victim {
        unrelated = Address::generate(&env);
    }

    client.guarded_send(&victim, &token_id, &unrelated, &500_000, &false);
    assert_eq!(token.balance(&unrelated), 500_000);
}

#[test]
fn removing_trusted_payee_clears_lookalike_block() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let victim = Address::generate(&env);
    let ada = Address::generate(&env);

    client.set_thresholds(&victim, &2, &2);
    client.register_trusted(&victim, &ada, &String::from_str(&env, "Ada Studio"));
    let poisoned = find_test_lookalike(&env, &ada, 2, 2);

    assert!(client.check_recipient(&victim, &poisoned).is_some());
    client.remove_trusted(&victim, &ada);
    assert!(client.check_recipient(&victim, &poisoned).is_none());
}

#[test]
fn remove_missing_payee_returns_not_found() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let victim = Address::generate(&env);
    let ghost = Address::generate(&env);

    assert_eq!(
        client.try_remove_trusted(&victim, &ghost),
        Err(Ok(GuardError::NotFound))
    );
}

#[test]
fn thresholds_roundtrip_and_default() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(TwinCheckGuard, ());
    let client = TwinCheckGuardClient::new(&env, &contract_id);

    let owner = Address::generate(&env);
    assert_eq!(
        client.get_thresholds(&owner),
        Thresholds {
            min_prefix: 3,
            min_suffix: 3
        }
    );

    client.set_thresholds(&owner, &4, &4);
    assert_eq!(
        client.get_thresholds(&owner),
        Thresholds {
            min_prefix: 4,
            min_suffix: 4
        }
    );
}

