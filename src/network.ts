import deployment from "./deployment.json";
import networks from "./networks.json";

// Every address and server that differs between networks. The contract keeps
// its own copy of the token and the oracles, which nobody can change.
export type NetworkName = keyof typeof networks;
if (!Object.hasOwn(networks, deployment.network))
  throw Error("Unknown network in src/deployment.json");
export const network = networks[deployment.network as NetworkName];
export const contractId = deployment.id;

export const transactionLink = (hash: string) =>
  `${network.explorer}/tx/${hash}`;
export const contractLink = `${network.explorer}/contract/${contractId}`;
