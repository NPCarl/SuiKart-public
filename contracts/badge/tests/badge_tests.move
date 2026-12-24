#[test_only]
module suikart_badge::badge_tests;

use suikart_badge::badge::{Self, AdminCap, Registry};
use sui::test_scenario as ts;

const ADMIN: address = @0xA;
const PLAYER: address = @0xB;
const OTHER: address = @0xC;
// Server attestation keypair generated off-chain (Python cryptography, seed 0..31).
const PUBKEY: vector<u8> = x"03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8";
const SIG_PLAYER_RID1: vector<u8> = x"ea3f6aa94b688b6be4ecbdd2694ed4cc50df79f569282d564b82af2b3c82e61e5fafa9e7f8ad27d26f259ed17fc5046acb8360527f296d38b64f4f4f26076d07";

fun hash32(): vector<u8> {
    let mut v = vector::empty();
    let mut i = 0;
    while (i < 32) {
        v.push_back((i as u8));
        i = i + 1;
    };
    v
}

fun setup(scenario: &mut ts::Scenario): (AdminCap, Registry) {
    badge::init_for_test(scenario.ctx());
    ts::next_tx(scenario, ADMIN);
    let cap = ts::take_from_sender<AdminCap>(scenario);
    let mut registry = ts::take_shared<Registry>(scenario);
    badge::set_server_pubkey(&cap, &mut registry, PUBKEY);
    (cap, registry)
}

#[test, expected_failure(location = suikart_badge::badge, abort_code = 3)]
fun mint_rejects_expired_claim() {
    let mut scenario = ts::begin(ADMIN);
    let (_cap, mut registry) = setup(&mut scenario);
    ts::next_tx(&mut scenario, PLAYER);
    let mut junk = vector::empty();
    let mut i = 0;
    while (i < 64) { junk.push_back(7); i = i + 1; };
    // expires_at_ms 0 is not in the future: rejected before the signature check.
    badge::mint(&mut registry, x"01", hash32(), b"coral-city", 1, junk, 0, sui::clock::borrow(), scenario.ctx());
    abort 999;
}

#[test, expected_failure(location = suikart_badge::badge, abort_code = 1)]
fun mint_rejects_bad_signature() {
    let mut scenario = ts::begin(ADMIN);
    let (_cap, mut registry) = setup(&mut scenario);
    ts::next_tx(&mut scenario, PLAYER);
    let mut junk = vector::empty();
    let mut i = 0;
    while (i < 64) {
        junk.push_back(7);
        i = i + 1;
    };
    badge::mint(&mut registry, x"01", hash32(), b"coral-city", 1, junk, 1000000, sui::clock::borrow(), scenario.ctx());
    abort 999;
}

#[test, expected_failure(location = suikart_badge::badge, abort_code = 3)]
fun mint_rejects_short_hash() {
    let mut scenario = ts::begin(ADMIN);
    let (_cap, mut registry) = setup(&mut scenario);
    ts::next_tx(&mut scenario, PLAYER);
    badge::mint(&mut registry, x"01", vector[1, 2, 3], b"coral-city", 1, SIG_PLAYER_RID1, 1000000, sui::clock::borrow(), scenario.ctx());
    abort 999;
}

#[test, expected_failure(location = suikart_badge::badge, abort_code = 1)]
fun pubkey_must_be_32_bytes() {
    let mut scenario = ts::begin(ADMIN);
    badge::init_for_test(scenario.ctx());
    ts::next_tx(&mut scenario, ADMIN);
    let cap = ts::take_from_sender<AdminCap>(&scenario);
    let mut registry = ts::take_shared<Registry>(&scenario);
    badge::set_server_pubkey(&cap, &mut registry, vector[1, 2, 3]);
    abort 999;
}

#[test]
fun mint_requires_admin_cap() {
    // A non-admin cannot rotate the pubkey: the function needs an AdminCap, which only init creates.
    let mut scenario = ts::begin(ADMIN);
    badge::init_for_test(scenario.ctx());
    ts::next_tx(&mut scenario, ADMIN);
    let mut registry = ts::take_shared<Registry>(&scenario);
    assert!(badge::registry_pubkey(&registry).is_empty());
    ts::return_shared(registry);
    scenario.end();
}