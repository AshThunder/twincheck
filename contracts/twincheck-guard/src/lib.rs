#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Vec,
};

const MAX_TRUSTED_PAYEES: u32 = 50;
const MAX_BLOCKED_LOG: u32 = 50;
const MAX_LABEL_LEN: u32 = 40;
const DEFAULT_MIN_PREFIX: u32 = 3; // 'G' + 2 chars
const DEFAULT_MIN_SUFFIX: u32 = 3; // last 3 chars
const MAX_STRKEY_BYTES: usize = 64;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardError {
    SelfNotAllowed = 1,
    AlreadyTrusted = 2,
    TrustedListFull = 3,
    NotFound = 4,
    LookalikeBlocked = 5,
    InvalidAmount = 6,
    InvalidLabel = 7,
    InvalidThreshold = 8,
    NotALookalike = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TrustedPayee {
    pub address: Address,
    pub label: String,
    pub added_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TwinAlert {
    pub matched_trusted: Address,
    pub matched_label: String,
    pub prefix_match: u32,
    pub suffix_match: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BlockedAttempt {
    pub sender: Address,
    pub poisoned: Address,
    pub matched_trusted: Address,
    pub matched_label: String,
    pub prefix_match: u32,
    pub suffix_match: u32,
    pub amount: i128,
    pub ledger_ts: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Thresholds {
    pub min_prefix: u32,
    pub min_suffix: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Trusted(Address),
    BlockedLog(Address),
    Thresholds(Address),
    TotalBlocked,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TrustedAddedEvent {
    #[topic]
    pub owner: Address,
    pub payee: Address,
    pub label: String,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LookalikeBlockedEvent {
    #[topic]
    pub sender: Address,
    pub poisoned: Address,
    pub matched_trusted: Address,
    pub prefix_match: u32,
    pub suffix_match: u32,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedTransferEvent {
    #[topic]
    pub sender: Address,
    pub recipient: Address,
    pub token: Address,
    pub amount: i128,
    pub override_used: bool,
}

#[contract]
pub struct TwinCheckGuard;

#[contractimpl]
impl TwinCheckGuard {
    /// Register a trusted payee for `owner`. Future `guarded_send` calls check
    /// every recipient against this list on-chain for prefix+suffix look-alikes.
    pub fn register_trusted(
        env: Env,
        owner: Address,
        payee: Address,
        label: String,
    ) -> Result<u32, GuardError> {
        owner.require_auth();
        if owner == payee {
            return Err(GuardError::SelfNotAllowed);
        }
        let label_len = label.len();
        if label_len == 0 || label_len > MAX_LABEL_LEN {
            return Err(GuardError::InvalidLabel);
        }

        let mut list = Self::load_trusted(&env, &owner);
        if list.len() >= MAX_TRUSTED_PAYEES {
            return Err(GuardError::TrustedListFull);
        }
        for i in 0..list.len() {
            if let Some(existing) = list.get(i) {
                if existing.address == payee {
                    return Err(GuardError::AlreadyTrusted);
                }
            }
        }

        list.push_back(TrustedPayee {
            address: payee.clone(),
            label: label.clone(),
            added_at: env.ledger().timestamp(),
        });
        env.storage()
            .persistent()
            .set(&DataKey::Trusted(owner.clone()), &list);

        TrustedAddedEvent {
            owner,
            payee,
            label,
        }
        .publish(&env);

        Ok(list.len())
    }

    /// Remove a trusted payee from `owner`'s list.
    pub fn remove_trusted(env: Env, owner: Address, payee: Address) -> Result<u32, GuardError> {
        owner.require_auth();
        let list = Self::load_trusted(&env, &owner);
        let mut next: Vec<TrustedPayee> = Vec::new(&env);
        let mut removed = false;
        for i in 0..list.len() {
            if let Some(item) = list.get(i) {
                if item.address == payee {
                    removed = true;
                } else {
                    next.push_back(item);
                }
            }
        }
        if !removed {
            return Err(GuardError::NotFound);
        }
        env.storage()
            .persistent()
            .set(&DataKey::Trusted(owner), &next);
        Ok(next.len())
    }

    /// Configure custom prefix/suffix look-alike thresholds for `owner`.
    /// Minimum prefix is 2 ('G' + 1 char), minimum suffix is 2.
    pub fn set_thresholds(
        env: Env,
        owner: Address,
        min_prefix: u32,
        min_suffix: u32,
    ) -> Result<(), GuardError> {
        owner.require_auth();
        if min_prefix < 2 || min_prefix > 12 || min_suffix < 2 || min_suffix > 12 {
            return Err(GuardError::InvalidThreshold);
        }
        env.storage().persistent().set(
            &DataKey::Thresholds(owner),
            &Thresholds {
                min_prefix,
                min_suffix,
            },
        );
        Ok(())
    }

    /// Read active thresholds for `owner`.
    pub fn get_thresholds(env: Env, owner: Address) -> Thresholds {
        Self::load_thresholds(&env, &owner)
    }

    /// Return all trusted payees registered by `owner`.
    pub fn get_trusted(env: Env, owner: Address) -> Vec<TrustedPayee> {
        Self::load_trusted(&env, &owner)
    }

    /// Read-only on-chain look-alike check: compares `recipient`'s StrKey bytes
    /// against every trusted payee of `owner`. Returns `Some(TwinAlert)` if
    /// `recipient` is a DIFFERENT address that shares >= min_prefix leading chars
    /// and >= min_suffix trailing chars with a trusted payee.
    pub fn check_recipient(env: Env, owner: Address, recipient: Address) -> Option<TwinAlert> {
        let list = Self::load_trusted(&env, &owner);
        let thresholds = Self::load_thresholds(&env, &owner);
        Self::find_lookalike(&env, &list, &recipient, &thresholds)
    }

    /// Transfer `amount` of `token` from `sender` to `recipient` ONLY IF
    /// `recipient` is not a look-alike of one of `sender`'s trusted payees
    /// (unless `allow_lookalike` is explicitly set to `true`).
    ///
    /// When a look-alike is detected and `allow_lookalike` is `false`, returns
    /// `Err(GuardError::LookalikeBlocked)` atomically before any token transfer.
    pub fn guarded_send(
        env: Env,
        sender: Address,
        token: Address,
        recipient: Address,
        amount: i128,
        allow_lookalike: bool,
    ) -> Result<(), GuardError> {
        sender.require_auth();
        if amount <= 0 {
            return Err(GuardError::InvalidAmount);
        }
        if sender == recipient {
            return Err(GuardError::SelfNotAllowed);
        }

        let list = Self::load_trusted(&env, &sender);
        let thresholds = Self::load_thresholds(&env, &sender);
        let alert = Self::find_lookalike(&env, &list, &recipient, &thresholds);

        if alert.is_some() && !allow_lookalike {
            return Err(GuardError::LookalikeBlocked);
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&sender, &recipient, &amount);

        GuardedTransferEvent {
            sender,
            recipient,
            token,
            amount,
            override_used: alert.is_some() && allow_lookalike,
        }
        .publish(&env);

        Ok(())
    }

    /// Record a verified on-chain receipt of a blocked address-poisoning attempt.
    /// The contract independently verifies that `poisoned` IS a genuine look-alike
    /// of one of `sender`'s trusted payees before recording.
    pub fn record_blocked_attempt(
        env: Env,
        sender: Address,
        poisoned: Address,
        amount: i128,
    ) -> Result<BlockedAttempt, GuardError> {
        sender.require_auth();
        if amount <= 0 {
            return Err(GuardError::InvalidAmount);
        }

        let list = Self::load_trusted(&env, &sender);
        let thresholds = Self::load_thresholds(&env, &sender);
        let alert = Self::find_lookalike(&env, &list, &poisoned, &thresholds)
            .ok_or(GuardError::NotALookalike)?;

        let entry = BlockedAttempt {
            sender: sender.clone(),
            poisoned: poisoned.clone(),
            matched_trusted: alert.matched_trusted.clone(),
            matched_label: alert.matched_label.clone(),
            prefix_match: alert.prefix_match,
            suffix_match: alert.suffix_match,
            amount,
            ledger_ts: env.ledger().timestamp(),
        };

        let mut log: Vec<BlockedAttempt> = env
            .storage()
            .persistent()
            .get(&DataKey::BlockedLog(sender.clone()))
            .unwrap_or_else(|| Vec::new(&env));
        if log.len() >= MAX_BLOCKED_LOG {
            log.pop_front();
        }
        log.push_back(entry.clone());
        env.storage()
            .persistent()
            .set(&DataKey::BlockedLog(sender.clone()), &log);

        let total: u64 = env
            .storage()
            .instance()
            .get(&DataKey::TotalBlocked)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&DataKey::TotalBlocked, &(total + 1));

        LookalikeBlockedEvent {
            sender,
            poisoned,
            matched_trusted: alert.matched_trusted,
            prefix_match: alert.prefix_match,
            suffix_match: alert.suffix_match,
            amount,
        }
        .publish(&env);

        Ok(entry)
    }

    /// Return recorded blocked poisoning attempts for `owner`.
    pub fn get_blocked_attempts(env: Env, owner: Address) -> Vec<BlockedAttempt> {
        env.storage()
            .persistent()
            .get(&DataKey::BlockedLog(owner))
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Return total blocked poisoning attempts logged across this contract.
    pub fn get_total_blocked(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::TotalBlocked)
            .unwrap_or(0)
    }

    fn load_trusted(env: &Env, owner: &Address) -> Vec<TrustedPayee> {
        env.storage()
            .persistent()
            .get(&DataKey::Trusted(owner.clone()))
            .unwrap_or_else(|| Vec::new(env))
    }

    fn load_thresholds(env: &Env, owner: &Address) -> Thresholds {
        env.storage()
            .persistent()
            .get(&DataKey::Thresholds(owner.clone()))
            .unwrap_or(Thresholds {
                min_prefix: DEFAULT_MIN_PREFIX,
                min_suffix: DEFAULT_MIN_SUFFIX,
            })
    }

    fn find_lookalike(
        _env: &Env,
        list: &Vec<TrustedPayee>,
        recipient: &Address,
        thresholds: &Thresholds,
    ) -> Option<TwinAlert> {
        // Exact match to any trusted payee is safe, never a look-alike.
        for i in 0..list.len() {
            if let Some(item) = list.get(i) {
                if item.address == *recipient {
                    return None;
                }
            }
        }

        let recip_str = recipient.to_string();
        let (r_buf, r_len) = Self::str_to_bytes(&recip_str);
        if r_len == 0 {
            return None;
        }

        let mut best: Option<TwinAlert> = None;
        let mut best_score: u32 = 0;

        for i in 0..list.len() {
            if let Some(item) = list.get(i) {
                let t_str = item.address.to_string();
                let (t_buf, t_len) = Self::str_to_bytes(&t_str);
                if t_len != r_len {
                    continue;
                }

                let (prefix_match, suffix_match) =
                    Self::count_edge_matches(&r_buf[..r_len], &t_buf[..t_len]);

                if prefix_match >= thresholds.min_prefix && suffix_match >= thresholds.min_suffix {
                    let score = prefix_match + suffix_match;
                    if score > best_score {
                        best_score = score;
                        best = Some(TwinAlert {
                            matched_trusted: item.address,
                            matched_label: item.label,
                            prefix_match,
                            suffix_match,
                        });
                    }
                }
            }
        }

        best
    }

    fn str_to_bytes(s: &String) -> ([u8; MAX_STRKEY_BYTES], usize) {
        let len = s.len() as usize;
        let mut buf = [0u8; MAX_STRKEY_BYTES];
        if len == 0 || len > MAX_STRKEY_BYTES {
            return (buf, 0);
        }
        s.copy_into_slice(&mut buf[..len]);
        (buf, len)
    }

    pub(crate) fn count_edge_matches(a: &[u8], b: &[u8]) -> (u32, u32) {
        let n = a.len().min(b.len());
        let mut prefix: u32 = 0;
        for i in 0..n {
            if a[i] == b[i] {
                prefix += 1;
            } else {
                break;
            }
        }
        let mut suffix: u32 = 0;
        for i in 0..n {
            if a[n - 1 - i] == b[n - 1 - i] {
                suffix += 1;
            } else {
                break;
            }
        }
        (prefix, suffix)
    }
}

#[cfg(test)]
mod test;
