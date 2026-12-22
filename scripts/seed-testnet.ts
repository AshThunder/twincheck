import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Worker } from "node:worker_threads";
import {
  Address,
  Asset,
  Contract,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { fundAccount, sendAndConfirm } from "./deploy.js";

const CONTRACT_ID =
  process.env.TWINCHECK_CONTRACT_ID ??
  "CDIZ4PUKPCV2V2DFRTZYFW66KLA63DEC7FOCNPAHVBCHV3VQSA4Z6PZF";
const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const HORIZON_URL = process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const NATIVE_XLM_SAC_TESTNET = Asset.native().contractId(Networks.TESTNET);

const WORKER_CODE = `
const { parentPort, workerData } = require("node:worker_threads");
const { Keypair } = require("@stellar/stellar-sdk");
const { target, minPrefix, minSuffix } = workerData;
const targetPrefix = target.slice(0, minPrefix);
const targetSuffix = target.slice(-minSuffix);
let attempts = 0;
while (true) {
  const kp = Keypair.random();
  const pub = kp.publicKey();
  attempts++;
  if (pub !== target && pub.startsWith(targetPrefix) && pub.endsWith(targetSuffix)) {
    parentPort.postMessage({ secret: kp.secret(), publicKey: pub, attempts });
    break;
  }
  if (attempts % 25000 === 0) {
    parentPort.postMessage({ progress: attempts });
  }
}
`;

async function grindVanityLookalike(
  target: string,
  minPrefix = 3,
  minSuffix = 3
): Promise<{ keypair: Keypair; totalAttempts: number; elapsedMs: number }> {
  const numWorkers = Math.max(1, Math.min(os.cpus().length, 8));
  const started = Date.now();
  process.stdout.write(
    `Grinding vanity look-alike for ${target} (prefix ${target.slice(0, minPrefix)} + suffix ${target.slice(-minSuffix)}) across ${numWorkers} threads...\n`
  );

  return new Promise((resolve, reject) => {
    const workers: Worker[] = [];
    const progressByWorker = new Map<number, number>();
    let done = false;

    const cleanup = () => {
      for (const w of workers) {
        w.terminate().catch(() => {});
      }
    };

    for (let i = 0; i < numWorkers; i++) {
      const w = new Worker(WORKER_CODE, {
        eval: true,
        workerData: { target, minPrefix, minSuffix },
      });
      workers.push(w);
      w.on("message", (msg: { secret?: string; publicKey?: string; attempts?: number; progress?: number }) => {
        if (done) return;
        if (msg.progress) {
          progressByWorker.set(i, msg.progress);
          return;
        }
        if (msg.secret && msg.publicKey) {
          done = true;
          progressByWorker.set(i, msg.attempts ?? 0);
          let totalAttempts = 0;
          for (const v of progressByWorker.values()) totalAttempts += v;
          cleanup();
          resolve({
            keypair: Keypair.fromSecret(msg.secret),
            totalAttempts,
            elapsedMs: Date.now() - started,
          });
        }
      });
      w.on("error", (err) => {
        if (!done) {
          done = true;
          cleanup();
          reject(err);
        }
      });
    }
  });
}

async function sendClassicPayment(
  horizon: Horizon.Server,
  from: Keypair,
  toPublicKey: string,
  amountXlm: string
): Promise<string> {
  const acct = await horizon.loadAccount(from.publicKey());
  const tx = new TransactionBuilder(acct, {
    fee: "1000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: toPublicKey,
        asset: Asset.native(),
        amount: amountXlm,
      })
    )
    .setTimeout(60)
    .build();
  tx.sign(from);
  const res = await horizon.submitTransaction(tx);
  return res.hash;
}

async function invokeContract(
  server: rpc.Server,
  horizon: Horizon.Server,
  signer: Keypair,
  contract: Contract,
  method: string,
  args: ReturnType<typeof nativeToScVal>[]
): Promise<string> {
  const acct = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(acct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
  const res = await sendAndConfirm(server, horizon, tx, signer);
  return res.txHash;
}

async function main(): Promise<void> {
  const server = new rpc.Server(RPC_URL);
  const horizon = new Horizon.Server(HORIZON_URL);
  const contract = new Contract(CONTRACT_ID);

  const victim = Keypair.random();
  const ada = Keypair.random();
  const kemi = Keypair.random();
  const tunde = Keypair.random();

  process.stdout.write(`Victim:       ${victim.publicKey()}\n`);
  process.stdout.write(`Ada Studio:   ${ada.publicKey()}\n`);
  process.stdout.write(`Kemi Cloud:   ${kemi.publicKey()}\n`);
  process.stdout.write(`Tunde Design: ${tunde.publicKey()}\n`);

  // Fund victim and 3 real payees in parallel
  await Promise.all([
    fundAccount(victim.publicKey()),
    fundAccount(ada.publicKey()),
    fundAccount(kemi.publicKey()),
    fundAccount(tunde.publicKey()),
  ]);

  // Grind a real vanity look-alike matching Ada Studio's first 3 and last 3 chars
  const { keypair: poisoner, totalAttempts, elapsedMs } = await grindVanityLookalike(
    ada.publicKey(),
    3,
    3
  );
  process.stdout.write(
    `Found vanity look-alike ${poisoner.publicKey()} in ${totalAttempts.toLocaleString()} keys (${(elapsedMs / 1000).toFixed(1)}s)\n`
  );
  await fundAccount(poisoner.publicKey());

  // 1. Real past payments from victim to real payees
  const txPastAda1 = await sendClassicPayment(horizon, victim, ada.publicKey(), "120");
  const txPastKemi = await sendClassicPayment(horizon, victim, kemi.publicKey(), "85");
  const txPastTunde = await sendClassicPayment(horizon, victim, tunde.publicKey(), "45");
  const txPastAda2 = await sendClassicPayment(horizon, victim, ada.publicKey(), "60");
  process.stdout.write(`Past payments sent: ${txPastAda1}, ${txPastKemi}, ${txPastTunde}, ${txPastAda2}\n`);

  // 2. Poisoning dust attack: look-alike sends 0.0001 XLM to victim so it appears at the top of victim's history
  const txDustAttack = await sendClassicPayment(horizon, poisoner, victim.publicKey(), "0.0001");
  process.stdout.write(`Dust poisoning tx: ${txDustAttack}\n`);

  // 3. Register trusted payees on twincheck-guard Soroban contract
  const txRegAda = await invokeContract(server, horizon, victim, contract, "register_trusted", [
    new Address(victim.publicKey()).toScVal(),
    new Address(ada.publicKey()).toScVal(),
    nativeToScVal("Ada Studio", { type: "string" }),
  ]);
  const txRegKemi = await invokeContract(server, horizon, victim, contract, "register_trusted", [
    new Address(victim.publicKey()).toScVal(),
    new Address(kemi.publicKey()).toScVal(),
    nativeToScVal("Kemi Cloud", { type: "string" }),
  ]);
  const txRegTunde = await invokeContract(server, horizon, victim, contract, "register_trusted", [
    new Address(victim.publicKey()).toScVal(),
    new Address(tunde.publicKey()).toScVal(),
    nativeToScVal("Tunde Design", { type: "string" }),
  ]);
  process.stdout.write(`Registered trusted payees: ${txRegAda}, ${txRegKemi}, ${txRegTunde}\n`);

  // 4. Attack-refused proof: simulate guarded_send to poisoned look-alike -> MUST FAIL with Error(Contract, #5)
  const victimAcct = await server.getAccount(victim.publicKey());
  const attackTx = new TransactionBuilder(victimAcct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "guarded_send",
        new Address(victim.publicKey()).toScVal(),
        new Address(NATIVE_XLM_SAC_TESTNET).toScVal(),
        new Address(poisoner.publicKey()).toScVal(),
        nativeToScVal(120_0000000n, { type: "i128" }),
        nativeToScVal(false, { type: "bool" })
      )
    )
    .setTimeout(60)
    .build();
  const attackSim = await server.simulateTransaction(attackTx);
  if (!rpc.Api.isSimulationError(attackSim) || !attackSim.error.includes("Error(Contract, #5)")) {
    throw new Error(`Expected LookalikeBlocked Error(Contract, #5), got: ${JSON.stringify(attackSim)}`);
  }
  process.stdout.write(`On-chain guarded_send REFUSED as expected: ${attackSim.error}\n`);

  // 5. Record verified blocked poisoning attempt on-chain
  const txBlockedReceipt = await invokeContract(
    server,
    horizon,
    victim,
    contract,
    "record_blocked_attempt",
    [
      new Address(victim.publicKey()).toScVal(),
      new Address(poisoner.publicKey()).toScVal(),
      nativeToScVal(120_0000000n, { type: "i128" }),
    ]
  );
  process.stdout.write(`Blocked attempt recorded on-chain: ${txBlockedReceipt}\n`);

  // 6. Execute clean guarded_send to REAL Ada Studio (25 XLM)
  const txCleanSend = await invokeContract(server, horizon, victim, contract, "guarded_send", [
    new Address(victim.publicKey()).toScVal(),
    new Address(NATIVE_XLM_SAC_TESTNET).toScVal(),
    new Address(ada.publicKey()).toScVal(),
    nativeToScVal(25_0000000n, { type: "i128" }),
    nativeToScVal(false, { type: "bool" }),
  ]);
  process.stdout.write(`Clean guarded_send to Ada Studio succeeded: ${txCleanSend}\n`);

  // 7. Fetch real Horizon payment history for victim to save in evidence/ + snapshot
  const horizonRes = await fetch(
    `${HORIZON_URL}/accounts/${victim.publicKey()}/payments?order=desc&limit=30`
  );
  const horizonJson = (await horizonRes.json()) as {
    _embedded?: {
      records?: Array<{
        id: string;
        type: string;
        created_at: string;
        transaction_hash: string;
        from?: string;
        to?: string;
        amount?: string;
        asset_type?: string;
        asset_code?: string;
      }>;
    };
  };
  const payments = (horizonJson._embedded?.records ?? [])
    .filter((r) => r.type === "payment")
    .map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      txHash: r.transaction_hash,
      from: r.from ?? "",
      to: r.to ?? "",
      amount: r.amount ?? "0",
      assetCode: r.asset_type === "native" ? "XLM" : r.asset_code ?? "ASSET",
    }));

  // Compute exact prefix/suffix match
  let prefixMatch = 0;
  for (let i = 0; i < ada.publicKey().length; i++) {
    if (ada.publicKey()[i] === poisoner.publicKey()[i]) prefixMatch++;
    else break;
  }
  let suffixMatch = 0;
  for (let i = 0; i < ada.publicKey().length; i++) {
    if (
      ada.publicKey()[ada.publicKey().length - 1 - i] ===
      poisoner.publicKey()[poisoner.publicKey().length - 1 - i]
    )
      suffixMatch++;
    else break;
  }

  const proof = {
    network: "Stellar Testnet",
    networkPassphrase: Networks.TESTNET,
    capturedAt: new Date().toISOString(),
    contractId: CONTRACT_ID,
    nativeXlmSac: NATIVE_XLM_SAC_TESTNET,
    wasmUploadTx: "c9b6b320c33e0c4a1b72992560031590e2f96aaed7b1d7cd5ce277c73338c247",
    contractDeployTx: "254012a6b8f80aec0a4132af9baa620290020497d16ac31bf7c9c8b4ae231c9e",
    accounts: {
      victim: victim.publicKey(),
      trustedPayees: [
        { label: "Ada Studio", address: ada.publicKey(), registerTx: txRegAda },
        { label: "Kemi Cloud", address: kemi.publicKey(), registerTx: txRegKemi },
        { label: "Tunde Design", address: tunde.publicKey(), registerTx: txRegTunde },
      ],
      poisonedLookalike: {
        address: poisoner.publicKey(),
        impersonating: ada.publicKey(),
        impersonatingLabel: "Ada Studio",
        prefixMatch,
        suffixMatch,
        vanityAttempts: totalAttempts,
        vanityElapsedMs: elapsedMs,
      },
    },
    transactions: {
      pastPayments: [
        { to: "Ada Studio", amountXlm: "120", txHash: txPastAda1 },
        { to: "Kemi Cloud", amountXlm: "85", txHash: txPastKemi },
        { to: "Tunde Design", amountXlm: "45", txHash: txPastTunde },
        { to: "Ada Studio", amountXlm: "60", txHash: txPastAda2 },
      ],
      dustPoisoningAttack: {
        from: poisoner.publicKey(),
        to: victim.publicKey(),
        amountXlm: "0.0001",
        txHash: txDustAttack,
      },
      onChainRefusal: {
        method: "guarded_send",
        recipient: poisoner.publicKey(),
        amountXlm: "120",
        result: "REFUSED",
        error: attackSim.error,
      },
      blockedAttemptReceipt: {
        method: "record_blocked_attempt",
        poisoned: poisoner.publicKey(),
        matchedTrusted: ada.publicKey(),
        amountXlm: "120",
        txHash: txBlockedReceipt,
      },
      cleanGuardedSend: {
        method: "guarded_send",
        recipient: ada.publicKey(),
        amountXlm: "25",
        txHash: txCleanSend,
      },
    },
    horizonPaymentsSnapshot: payments,
  };

  fs.writeFileSync(
    path.resolve("evidence/testnet-proof.json"),
    JSON.stringify(proof, null, 2) + "\n"
  );
  process.stdout.write("Saved evidence/testnet-proof.json\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
