import { networkPassphrase } from "../chain";
import { network as current } from "../network";

export class WalletError extends Error {}

// Varial is the browser extension formerly called Freighter. Both answer the
// same messages. A local wallet never loads this.
async function extension() {
  const sdk = await import("@stellar/varial-sdk");
  // Every other call waits forever when the extension is missing.
  if (!(await sdk.isConnected()).isConnected)
    throw new WalletError(
      "Varial not found. Install or enable the extension, then reload.",
    );
  return sdk;
}

// The wallet reports a declined request as a value, so turn it into an error.
function answer<T extends { error?: { message: string } }>(reply: T) {
  if (reply.error)
    throw new WalletError(
      "Varial rejected the request. Check your account and network.",
    );
  return reply;
}

export async function connect() {
  const varial = await extension();
  const { address } = answer(await varial.requestAccess());
  if (!address) throw new WalletError("Unlock Varial, then connect again.");
  const network = answer(await varial.getNetwork());
  if (network.networkPassphrase !== networkPassphrase)
    throw new WalletError(
      `Switch Varial to ${current.name}, then connect again.`,
    );
  return address;
}

export async function sign(address: string, transaction: string) {
  const varial = await extension();
  if (answer(await varial.getNetwork()).networkPassphrase !== networkPassphrase)
    throw new WalletError(`Switch Varial to ${current.name} before signing.`);
  const { signedTxXdr, signerAddress } = answer(
    await varial.signTransaction(transaction, { networkPassphrase, address }),
  );
  if (!signedTxXdr)
    throw new WalletError("Varial did not sign the transaction.");
  // The signer is optional in the reply. The network rejects a wrong one too.
  if (signerAddress && signerAddress !== address)
    throw new WalletError(
      "Varial signed with another account. Switch to " + address,
    );
  return signedTxXdr;
}
