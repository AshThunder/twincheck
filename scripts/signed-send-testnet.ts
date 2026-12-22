/**
 * Proves the exact build -> simulate -> prepare -> sign -> submit -> poll path used by the
 * browser, with a local keypair standing in for Freighter (the extension cannot run headless).
 * Writes evidence/signed-send-proof.json.
 */
import fs from "node:fs";
import path from "node:path";
import { Horizon, Keypair, Networks } from "@stellar/stellar-sdk";
import { fundAccount } from "./deploy.js";
import {
  buildGuardedSendOp,
  buildRegisterTrustedOp,
  createKeypairSigner,
  friendbotUrl,
  invokeSigned,
  xlmToStroops,
} from "../src/lib/tx.js";

const proof = JSON.parse(fs.readFileSync(path.resolve("evidence/testnet-proof.json"), "utf8")) as {
  contractId: string;
  accounts: {
    trustedPayees: Array<{ label: string; address: string }>;
    poisonedLookalike: { address: string };
  };
};
const HORIZON_URL = "https://horizon-testnet.stellar.org";

async function balance(addr: string): Promise<string> {
  const h = new Horizon.Server(HORIZON_URL);
  try {
    const a = await h.loadAccount(addr);
    return a.balances.find((b) => b.asset_type === "native")?.balance ?? "0";
  } catch {
    return "unfunded";
  }
}

async function main() {
  const sender = Keypair.random();
  const unfunded = Keypair.random();
  const payee = proof.accounts.trustedPayees[0];
  const poisoned = proof.accounts.poisonedLookalike.address;
  const signer = createKeypairSigner(sender);
  const log = (m: string) => process.stdout.write(m + "\n");

  log(`Sender (local keypair adapter): ${sender.publicKey()}`);

  // 0. Unfunded sender -> unfunded outcome with Friendbot link (no tx)
  const unfundedOutcome = await invokeSigned({
    method: "register_trusted",
    signer: createKeypairSigner(unfunded),
    operation: buildRegisterTrustedOp({ owner: unfunded.publicKey(), payee: payee.address, label: payee.label }),
  });
  log(`Unfunded check: ${unfundedOutcome.kind}`);

  await fundAccount(sender.publicKey());

  // 1. register_trusted signed by the sender
  const reg = await invokeSigned({
    method: "register_trusted",
    signer,
    operation: buildRegisterTrustedOp({ owner: sender.publicKey(), payee: payee.address, label: payee.label }),
  });
  log(`register_trusted: ${reg.kind} ${reg.kind === "success" ? reg.txHash : ""}`);
  if (reg.kind !== "success") throw new Error("register_trusted failed: " + JSON.stringify(reg));

  // 2. guarded_send to the poisoned look-alike -> refused in simulation, nothing signed or submitted
  const refused = await invokeSigned({
    method: "guarded_send",
    signer,
    operation: buildGuardedSendOp({ sender: sender.publicKey(), recipient: poisoned, stroops: xlmToStroops("5")!, allowLookalike: false }),
  });
  log(`guarded_send to look-alike: ${refused.kind}`);
  if (refused.kind !== "lookalike-refused") throw new Error("expected refusal");

  // 3. guarded_send 5 XLM to the real trusted payee, signed and submitted
  const before = await balance(payee.address);
  const send = await invokeSigned({
    method: "guarded_send",
    signer,
    operation: buildGuardedSendOp({ sender: sender.publicKey(), recipient: payee.address, stroops: xlmToStroops("5")!, allowLookalike: false }),
  });
  log(`guarded_send to real payee: ${send.kind} ${send.kind === "success" ? send.txHash : JSON.stringify(send)}`);
  if (send.kind !== "success") throw new Error("guarded_send failed");
  const after = await balance(payee.address);

  // 4. guarded_send with more than the balance -> insufficient balance
  const tooMuch = await invokeSigned({
    method: "guarded_send",
    signer,
    operation: buildGuardedSendOp({ sender: sender.publicKey(), recipient: payee.address, stroops: xlmToStroops("100000")!, allowLookalike: false }),
  });
  log(`guarded_send over balance: ${tooMuch.kind} ${"detail" in tooMuch ? tooMuch.detail.slice(0, 200) : ""}`);

  // 5. register the same payee again -> contract error AlreadyTrusted (#2)
  const dup = await invokeSigned({
    method: "register_trusted",
    signer,
    operation: buildRegisterTrustedOp({ owner: sender.publicKey(), payee: payee.address, label: payee.label }),
  });
  log(`duplicate register_trusted: ${dup.kind} ${"name" in dup ? dup.name : ""}`);

  const out = {
    network: "Stellar Testnet",
    networkPassphrase: Networks.TESTNET,
    capturedAt: new Date().toISOString(),
    contractId: proof.contractId,
    signerAdapter: "local keypair (scripts/signed-send-testnet.ts) — Freighter extension not available headless",
    path: "build -> simulate -> prepare -> sign -> submit -> poll (src/lib/tx.ts invokeSigned)",
    sender: sender.publicKey(),
    trustedPayee: payee,
    poisonedLookalike: poisoned,
    results: {
      unfundedSender: { outcome: unfundedOutcome.kind, address: unfunded.publicKey(), friendbotUrl: friendbotUrl(unfunded.publicKey()) },
      registerTrusted: { outcome: reg.kind, txHash: reg.txHash },
      guardedSendLookalikeRefused: { outcome: refused.kind, detail: refused.kind === "lookalike-refused" ? refused.detail : "", note: "Refused during simulation, so no transaction was signed or submitted and there is no tx hash." },
      guardedSendRealPayee: { outcome: send.kind, txHash: send.txHash, amountXlm: "5", payeeBalanceBeforeXlm: before, payeeBalanceAfterXlm: after },
      guardedSendOverBalance: { outcome: tooMuch.kind, detail: "detail" in tooMuch ? tooMuch.detail.slice(0, 400) : "" },
      duplicateRegister: { outcome: dup.kind, name: "name" in dup ? dup.name : "" },
    },
  };
  fs.writeFileSync(path.resolve("evidence/signed-send-proof.json"), JSON.stringify(out, null, 2) + "\n");
  log("Saved evidence/signed-send-proof.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
