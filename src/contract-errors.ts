// Plain explanations for the codes in contracts/src/error.rs.
export const CONTRACT_ERRORS: Record<number, string> = {
  1: "The proof's public values are malformed. Create it again.",
  2: "The proof does not match the ledger. Sync the vault and try again.",
  3: "The two sides of this trade do not match. Request a new quote.",
  4: "This trade is already open.",
  5: "This trade has already ended or was never opened.",
  6: "This expiry is not supported. Choose another one.",
  7: "This quote has expired. Request a new one.",
  8: "This trade has not expired yet.",
  9: "This market is not supported.",
  10: "These funds were already spent. Sync the vault.",
  11: "This proof is too old. Sync the vault and try again.",
  13: "Enter an amount above zero.",
  15: "This withdrawal belongs to another account.",
  16: "The USDC transfer failed. Check the account's balance and that it accepts USDC.",
};

// The contract refused, so nothing changed on the ledger. That differs from a
// lost or late response, where the caller has to sync before trying again.
export class ContractError extends Error {
  constructor(readonly code: number) {
    super(CONTRACT_ERRORS[code] ?? `The contract refused this (${code}).`);
  }
}

export function parseContractError(simulationError: string) {
  const code = /Error\(Contract, #(\d+)\)/.exec(simulationError)?.[1];
  return code === undefined ? undefined : new ContractError(Number(code));
}
