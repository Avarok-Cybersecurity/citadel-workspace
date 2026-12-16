//! The guarantee algebra's compile-fail cases: each file under `guarantees_ui/` must be refused,
//! with the diagnostic recorded beside it. The positive cases are unit tests in
//! `src/guarantees/tests.rs`, where compiling is the proof.

#[test]
fn guarantees_refuse_what_was_not_earned() {
    trybuild::TestCases::new().compile_fail("tests/guarantees_ui/*.rs");
}
