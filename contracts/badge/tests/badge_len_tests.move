#[test_only]
module suikart_badge::badge_len_tests;

use suikart_badge::badge::{Self, Registry};
use sui::test_scenario as ts;

#[test]
fun push_len_256_bytes() {
    let mut scenario = ts::begin(@0xA);
    badge::init_for_test(scenario.ctx());
    ts::next_tx(&mut scenario, @0xA);
    let registry = ts::take_shared<Registry>(&scenario);
    let mut big = vector::empty<u8>(); let mut i = 0; while (i < 300) { big.push_back((i % 251) as u8); i = i + 1; };
    let m = badge::claim_message(object::id_address(&registry), &big, &x"00", @0x1, &b"t", 1, 1000000);
    // Length prefix for race_id should be 300 = 0x12c little-endian: 44, 1, 0, ...
    assert!(m[42] == 44 && m[43] == 1 && m[44] == 0 && m[45] == 0);
    ts::return_shared(registry);
    scenario.end();
}
