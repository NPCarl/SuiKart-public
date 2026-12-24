/// SuiKart achievement badges (, Phase 2).
///
/// A badge is a soulbound receipt for one server-verified race result: the race id and the final state hash
/// the race Worker's replay proof re-ran and matched, plus the track and finishing position. The race server
/// signs a domain-tagged claim (`SUIKART_V1` + registry id + race id + state hash + recipient + track +
/// position) with its ed25519 attestation key; `mint` verifies that signature on chain against the pubkey
/// stored in the shared registry, so a badge can only be minted for a result the server actually verified,
/// and only for the wallet it was signed for. Badges have `key` only (no `store`), so they cannot be
/// transferred or sold. The 60 Hz sim and replay proof stay off chain; this is a receipt, not gameplay.
/// Publishing needs an owner wallet and SUI for gas; until then the package is build/test-only.
module suikart_badge::badge;

use sui::clock::Clock;
use sui::ed25519;
use sui::table::{Self, Table};

/// Capability held by the deployer only; gates the attestation pubkey.
public struct AdminCap has key { id: UID }

public struct Badge has key {
    id: UID,
    race_id: vector<u8>,
    state_hash: vector<u8>,
    track_id: vector<u8>,
    position: u8,
    recipient: address,
    minted_at_ms: u64,
}

public struct MintKey has copy, drop, store {
    recipient: address,
    race_id: vector<u8>,
}

/// The shared registry: the attestation pubkey and the set of results already minted (one badge each).
public struct Registry has key {
    id: UID,
    server_pubkey: vector<u8>,
    minted: Table<MintKey, bool>,
}

const EBadSignature: u64 = 1;
const EAlreadyMinted: u64 = 2;
const EBadHash: u64 = 3;
const EPubkeyUnset: u64 = 4;

/// One-time setup: create the shared registry and hand the AdminCap to the publisher.
fun init(ctx: &mut TxContext) {
    make_registry(ctx);
}

#[test_only]
public fun init_for_test(ctx: &mut TxContext) {
    make_registry(ctx);
}

fun make_registry(ctx: &mut TxContext) {
    let registry = Registry {
        id: object::new(ctx),
        server_pubkey: vector::empty(),
        minted: table::new(ctx),
    };
    transfer::share_object(registry);
    transfer::transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
}

/// The deployer (AdminCap) registers the race server's attestation pubkey (32 bytes).
public entry fun set_server_pubkey(_cap: &AdminCap, registry: &mut Registry, pubkey: vector<u8>) {
    assert!(pubkey.length() == 32, EBadSignature);
    registry.server_pubkey = pubkey;
}

fun push_len(m: &mut vector<u8>, len: u64) {
    let mut i = 0;
    while (i < 8) {
        // `as u8` aborts on overflow, so mask first.
        m.push_back((((len >> (i * 8)) & 0xff) as u8));
        i = i + 1;
    };
}

fun message(
    registry_id: address,
    race_id: &vector<u8>,
    state_hash: &vector<u8>,
    recipient: address,
    track_id: &vector<u8>,
    position: u8,
    expires_at_ms: u64,
): vector<u8> {
    let mut m = b"SUIKART_V1";
    m.append(registry_id.to_bytes());
    push_len(&mut m, race_id.length());
    m.append(*race_id);
    m.append(*state_hash);
    m.append(recipient.to_bytes());
    push_len(&mut m, track_id.length());
    m.append(*track_id);
    m.push_back(position);
    push_len(&mut m, expires_at_ms);
    m
}

/// Mint a soulbound badge to the caller, given the server's signature over this race result for the caller.
public entry fun mint(
    registry: &mut Registry,
    race_id: vector<u8>,
    state_hash: vector<u8>,
    track_id: vector<u8>,
    position: u8,
    signature: vector<u8>,
    expires_at_ms: u64,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(state_hash.length() == 32, EBadHash);
    assert!(race_id.length() > 0, EBadHash);
    assert!(track_id.length() > 0, EBadHash);
    assert!(expires_at_ms > clock.timestamp_ms(), EBadHash);
    assert!(registry.server_pubkey.length() == 32, EPubkeyUnset);
    assert!(signature.length() == 64, EBadSignature);
    let sender = ctx.sender();
    let key = MintKey { recipient: sender, race_id: *&race_id };
    assert!(!registry.minted.contains(key), EAlreadyMinted);
    assert!(
        ed25519::ed25519_verify(
            &signature,
            &registry.server_pubkey,
            &message(object::id_address(registry), &race_id, &state_hash, sender, &track_id, position, expires_at_ms),
        ),
        EBadSignature,
    );
    let badge = Badge {
        id: object::new(ctx),
        race_id,
        state_hash,
        track_id,
        position,
        recipient: sender,
        minted_at_ms: clock.timestamp_ms(),
    };
    registry.minted.add(key, true);
    transfer::transfer(badge, sender);
}

#[test_only]
public fun registry_pubkey(registry: &Registry): vector<u8> {
    registry.server_pubkey
}

#[test_only]
public fun verify_claim(registry: &Registry, signature: vector<u8>, m: vector<u8>): bool {
    ed25519::ed25519_verify(&signature, &registry.server_pubkey, &m)
}

#[test_only]
public fun claim_message(
    registry_id: address,
    race_id: &vector<u8>,
    state_hash: &vector<u8>,
    recipient: address,
    track_id: &vector<u8>,
    position: u8,
    expires_at_ms: u64,
): vector<u8> {
    message(registry_id, race_id, state_hash, recipient, track_id, position, expires_at_ms)
}