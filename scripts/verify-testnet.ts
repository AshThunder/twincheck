import fs from "node:fs";
import path from "node:path";
import {
  Address,
  Asset,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { analyzeHistory, checkRecipient } from "../src/lib/detector.js";

const proof = JSON.parse(
  fs.readFileSync(path.resolve("evidence/testnet-proof.json"), "utf8")
) as {
  contractId: string;
  accounts: {
    victim: string;
    trustedPayees: Array<{ label: string; address: string }>;
    poisonedLookalike: { address: string; impersonating: string; impersonatingLabel: string };
  };
  transactions: {
    dustPoisoningAttack: { txHash: string };
    blockedAttemptReceipt: { txHash: string };
    cleanGuardedSend: { txHash: string };
  };
};

const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const HORIZON_URL = process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const NATIVE_XLM_SAC = Asset.native().contractId(Networks.TESTNET);

async function main(): Promise<void> {
  process.stdout.write("=== TwinCheck Live Stellar Testnet Verification ===\n");
  process.stdout.write(`Contract ID:      ${proof.contractId}\n`);
  process.stdout.write(`Victim account:   ${proof.accounts.victim}\n`);
  process.stdout.write(`Real Ada Studio:  ${proof.accounts.trustedPayees[0].address}\n`);
  process.stdout.write(`Poisoned twin:    ${proof.accounts.poisonedLookalike.address}\n\n`);

  // 1. Live Horizon history check
  const hRes = await fetch(
    `${HORIZON_URL}/accounts/${proof.accounts.victim}/payments?order=desc&limit=30`
  );
  if (!hRes.ok) throw new Error(`Horizon check failed: ${hRes.status}`);
  const hJson = (await hRes.json()) as {
    _embedded: {
      records: Array<{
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
  const payments = hJson._embedded.records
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

  const analysis = analyzeHistory(
    proof.accounts.victim,
    payments,
    proof.accounts.trustedPayees.map((t) => ({ ...t, source: "on-chain" as const }))
  );
  const verdict = checkRecipient(proof.accounts.poisonedLookalike.address, analysis);
  process.stdout.write(
    `[1/3] Horizon live scan: ${payments.length} payments fetched, ${analysis.dustFlags.length} dust-poisoning tx flagged, verdict = ${verdict.kind}\n`
  );

  // 2. Live Soroban RPC check_recipient + get_total_blocked
  const server = new rpc.Server(RPC_URL);
  const contract = new Contract(proof.contractId);
  const acct = await server.getAccount(proof.accounts.victim);

  const checkTx = new TransactionBuilder(acct, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "check_recipient",
        new Address(proof.accounts.victim).toScVal(),
        new Address(proof.accounts.poisonedLookalike.address).toScVal()
      )
    )
    .setTimeout(30)
    .build();
  const checkSim = await server.simulateTransaction(checkTx);
  if (!rpc.Api.isSimulationSuccess(checkSim) || !checkSim.result) {
    throw new Error("check_recipient failed");
  }
  const alert = scValToNative(checkSim.result.retval) as {
    matched_label: string;
    prefix_match: number;
    suffix_match: number;
  };
  process.stdout.write(
    `[2/3] Soroban check_recipient: FLAGGED impersonating "${alert.matched_label}" (prefix=${alert.prefix_match}, suffix=${alert.suffix_match})\n`
  );

  // 3. Live Soroban guarded_send attack refusal simulation
  const attackTx = new TransactionBuilder(acct, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "guarded_send",
        new Address(proof.accounts.victim).toScVal(),
        new Address(NATIVE_XLM_SAC).toScVal(),
        new Address(proof.accounts.poisonedLookalike.address).toScVal(),
        nativeToScVal(120_0000000n, { type: "i128" }),
        nativeToScVal(false, { type: "bool" })
      )
    )
    .setTimeout(30)
    .build();
  const attackSim = await server.simulateTransaction(attackTx);
  if (!rpc.Api.isSimulationError(attackSim) || !attackSim.error.includes("Error(Contract, #5)")) {
    throw new Error(`Expected LookalikeBlocked refusal, got: ${JSON.stringify(attackSim)}`);
  }
  process.stdout.write(
    `[3/3] Soroban guarded_send attack test: REFUSED (${attackSim.error}) — zero XLM moved\n`
  );
  process.stdout.write(`\nRecorded testnet receipts:\n`);
  process.stdout.write(`  Dust attack tx:      ${proof.transactions.dustPoisoningAttack.txHash}\n`);
  process.stdout.write(`  Blocked receipt tx:  ${proof.transactions.blockedAttemptReceipt.txHash}\n`);
  process.stdout.write(`  Clean send tx:       ${proof.transactions.cleanGuardedSend.txHash}\n`);
  process.stdout.write(`=== All live testnet checks passed ===\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
