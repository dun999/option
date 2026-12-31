//! Events let anyone follow the venue without decoding transactions. They
//! repeat only values that are already public. Never add trade terms here.

use soroban_sdk::{contractevent, U256};

#[contractevent]
pub struct TradeOpened {
    #[topic]
    pub trade: U256,
    pub expiry: u64,
}

#[contractevent]
pub struct TradeSettled {
    #[topic]
    pub trade: U256,
}

/// Both traders ended the trade before settlement.
#[contractevent]
pub struct TradeClosed {
    #[topic]
    pub trade: U256,
}

/// One side has a new holder, and the trade continues as `next`. The other
/// trader needs `holder`, the new public key, to settle.
#[contractevent]
pub struct TradeTransferred {
    #[topic]
    pub trade: U256,
    pub next: U256,
    pub holder: U256,
}

/// The final price of one market at one expiry. `sources` counts the oracles
/// that support it: 2 for a cross-checked price, 1 for Reflector alone, and 0
/// when no price was accepted and trades refund.
#[contractevent]
pub struct PriceRecorded {
    #[topic]
    pub expiry: u64,
    #[topic]
    pub market: u32,
    pub price: u64,
    pub sources: u32,
}

/// The oracles disagree, so no price was recorded.
#[contractevent]
pub struct PriceHeld {
    #[topic]
    pub expiry: u64,
    #[topic]
    pub market: u32,
    pub reflector: u64,
    pub redstone: u64,
}
