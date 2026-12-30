use soroban_sdk::{contracterror, panic_with_error, Env};

/// Codes are part of the public interface. Append new ones, never renumber.
/// The app explains them in `src/contract-errors.ts`.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// The public signals have the wrong count or a value out of range.
    InvalidSignals = 1,
    /// The Groth16 proof does not verify for these signals.
    InvalidProof = 2,
    /// The buyer's and seller's proofs do not describe one trade.
    TradeMismatch = 3,
    TradeExists = 4,
    /// The trade was never opened or is already settled.
    TradeNotOpen = 5,
    /// Not on a five-minute boundary, or too far in the future.
    InvalidExpiry = 6,
    /// The quote's deadline has passed or does not precede expiry.
    QuoteExpired = 7,
    /// The trade or price is requested before its expiry.
    NotExpired = 8,
    InvalidMarketRange = 9,
    NoteSpent = 10,
    UnknownNote = 11,
    NoteExists = 12,
    InvalidAmount = 13,
    InsufficientBalance = 14,
    /// The proof pays a different account.
    WrongRecipient = 15,
}

pub fn ensure(e: &Env, condition: bool, error: Error) {
    if !condition {
        panic_with_error!(e, error);
    }
}
