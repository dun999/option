import {
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
  type Keypair,
} from "@stellar/stellar-sdk";
import {
  contract,
  networkPassphrase,
  notePages,
  retry,
  server,
  storageKey,
  submit,
} from "../chain";

// Stellar archives storage that nobody pays to keep. Writing extends an entry's
// life, but a full page of notes is never written again. Extend those here, long
// before they run out, because a wallet needs every page to spend anything.
const LOW = 500_000;
const EXTEND_TO = 1_100_000;
const KEYS_PER_TRANSACTION = 40;

type Kind = "extend" | "restore";
type Work = { kind: Kind; keys: xdr.LedgerKey[] };

const instanceKey = () =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: contract.address().toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

const encoded = (key: xdr.LedgerKey) => key.toXDR("base64");

function chunks<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );
}

// Everything the vault needs to stay readable, and what each part needs now.
export async function inspectStorage(): Promise<Work[]> {
  const [instance] = (await retry(() => server.getLedgerEntries(instanceKey())))
    .entries;
  if (instance?.val.type !== "contractData")
    throw Error("The contract is not on this network.");
  const { val } = instance.val.contractData;
  const code =
    val.type === "scvContractInstance" &&
    val.instance.executable.type === "contractExecutableWasm"
      ? [
          xdr.LedgerKey.contractCode(
            new xdr.LedgerKeyContractCode({
              hash: val.instance.executable.wasmHash,
            }),
          ),
        ]
      : [];
  const pages = await notePages();
  const keys = [instanceKey(), ...code, storageKey("Tree"), ...pages];

  const low: xdr.LedgerKey[] = [];
  const missing: xdr.LedgerKey[] = [];
  for (const batch of chunks(keys, 100)) {
    const { entries, latestLedger } = await retry(() =>
      server.getLedgerEntries(...batch),
    );
    const lives = new Map(
      entries.map((entry) => [
        encoded(entry.key),
        (entry.liveUntilLedgerSeq ?? 0) - latestLedger,
      ]),
    );
    for (const key of batch) {
      const life = lives.get(encoded(key));
      if (life === undefined) missing.push(key);
      else if (life < LOW) low.push(key);
    }
  }
  const work = (kind: Kind, keys: xdr.LedgerKey[]) =>
    chunks(keys, KEYS_PER_TRANSACTION).map((keys) => ({ kind, keys }));
  return [...work("restore", missing), ...work("extend", low)];
}

export async function preserveStorage(signer: Keypair) {
  const work = await inspectStorage();
  for (const { kind, keys } of work) {
    const data = new SorobanDataBuilder();
    if (kind === "extend") data.setReadOnly(keys);
    else data.setReadWrite(keys);
    const transaction = new TransactionBuilder(
      await server.getAccount(signer.publicKey()),
      { fee: "10000", networkPassphrase },
    )
      .addOperation(
        kind === "extend"
          ? Operation.extendFootprintTtl({ extendTo: EXTEND_TO })
          : Operation.restoreFootprint({}),
      )
      .setSorobanData(data.build())
      .setTimeout(120)
      .build();
    const ready = await server.prepareTransaction(transaction);
    ready.sign(signer);
    await submit(ready);
  }
  return work.reduce((sum, { keys }) => sum + keys.length, 0);
}
