import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { CONTRACT_ID, RPC_URL } from "./snapshot";

export const TESTNET_PASSPHRASE: string = Networks.TESTNET;
export const NATIVE_XLM_SAC_TESTNET: string = Asset.native().contractId(Networks.TESTNET);
export const FRIENDBOT_BASE = "https://friendbot.stellar.org";

/** Who signs the prepared transaction XDR. Freighter in the browser; a local keypair in scripts/tests. */
export interface TxSigner {
  readonly kind: "freighter" | "keypair";
  readonly address: string;
  /** Returns the network passphrase the wallet is currently on (null if unknown). */
  getNetworkPassphrase(): Promise<string | null>;
  /** Returns the signed XDR, or a rejection reason. */
  sign(xdr: string, networkPassphrase: string): Promise<{ signedXdr: string } | { rejected: true; message: string }>;
}

export type InvokeOutcome =
  | { kind: "success"; method: string; txHash: string; returnValue: unknown; overrideUsed: boolean }
  | { kind: "lookalike-refused"; method: string; detail: string }
  | { kind: "contract-error"; method: string; code: number | null; name: string; detail: string }
  | { kind: "user-rejected"; method: string; detail: string }
  | { kind: "wrong-network"; method: string; walletNetwork: string }
  | { kind: "unfunded"; method: string; address: string; friendbotUrl: string }
  | { kind: "insufficient-balance"; method: string; detail: string; txHash?: string }
  | { kind: "failed"; method: string; detail: string; txHash?: string };

export type GuardMethod = "guarded_send" | "register_trusted";

export const CONTRACT_ERRORS: Record<number, string> = {
  1: "SelfNotAllowed",
  2: "AlreadyTrusted",
  3: "TrustedListFull",
  4: "NotFound",
  5: "LookalikeBlocked",
  6: "InvalidAmount",
  7: "InvalidLabel",
  8: "InvalidThreshold",
  9: "NotALookalike",
};

export function friendbotUrl(address: string): string {
  return `${FRIENDBOT_BASE}?addr=${encodeURIComponent(address)}`;
}

/** XLM amount string (e.g. "12.5") to stroops. Returns null for invalid or non-positive input. */
export function xlmToStroops(amount: string): bigint | null {
  const t = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  const stroops = BigInt(whole) * 10_000_000n + BigInt((frac + "0000000").slice(0, 7));
  return stroops > 0n ? stroops : null;
}

export function buildGuardedSendOp(args: {
  sender: string;
  recipient: string;
  stroops: bigint;
  allowLookalike: boolean;
  contractId?: string;
}) {
  const c = new Contract(args.contractId ?? CONTRACT_ID);
  return c.call(
    "guarded_send",
    new Address(args.sender).toScVal(),
    new Address(NATIVE_XLM_SAC_TESTNET).toScVal(),
    new Address(args.recipient).toScVal(),
    nativeToScVal(args.stroops, { type: "i128" }),
    nativeToScVal(args.allowLookalike, { type: "bool" })
  );
}

export function buildRegisterTrustedOp(args: {
  owner: string;
  payee: string;
  label: string;
  contractId?: string;
}) {
  const c = new Contract(args.contractId ?? CONTRACT_ID);
  return c.call(
    "register_trusted",
    new Address(args.owner).toScVal(),
    new Address(args.payee).toScVal(),
    nativeToScVal(args.label, { type: "string" })
  );
}

export function contractErrorCode(message: string): number | null {
  const m = /Error\(Contract, #(\d+)\)/.exec(message);
  return m ? Number(m[1]) : null;
}

function isAccountMissing(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not found|404/i.test(msg);
}

function classifySimulationError(method: string, detail: string): InvokeOutcome {
  if (/insufficient|balance is not sufficient|underfunded|resulting balance is not within/i.test(detail)) {
    return { kind: "insufficient-balance", method, detail };
  }
  const code = contractErrorCode(detail);
  // Stellar Asset Contract balance error (seen live on testnet: "Error(Contract, #10)").
  if (code === 10) return { kind: "insufficient-balance", method, detail };
  if (code === 5) return { kind: "lookalike-refused", method, detail };
  if (code !== null) {
    return { kind: "contract-error", method, code, name: CONTRACT_ERRORS[code] ?? "Unknown", detail };
  }
  if (/trustline entry is missing|trustline/i.test(detail)) {
    return { kind: "contract-error", method, code: null, name: "TrustlineMissing", detail };
  }
  return { kind: "failed", method, detail };
}

export interface RpcLike {
  getAccount(address: string): Promise<Account>;
  simulateTransaction(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse>;
  prepareTransaction(tx: Transaction): Promise<Transaction>;
  sendTransaction(tx: Transaction): Promise<rpc.Api.SendTransactionResponse>;
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
}

/**
 * build -> simulate -> prepare -> sign -> submit -> poll.
 * Simulation runs before the wallet prompt, so a look-alike refusal never asks for a signature.
 */
export async function invokeSigned(args: {
  method: GuardMethod;
  signer: TxSigner;
  operation: ReturnType<typeof buildGuardedSendOp>;
  overrideUsed?: boolean;
  server?: RpcLike;
  pollIntervalMs?: number;
  maxPolls?: number;
}): Promise<InvokeOutcome> {
  const { method, signer } = args;
  const server: RpcLike = args.server ?? (new rpc.Server(RPC_URL) as unknown as RpcLike);

  // 1. Network check before building anything
  let walletNetwork: string | null = null;
  try {
    walletNetwork = await signer.getNetworkPassphrase();
  } catch (err) {
    return { kind: "failed", method, detail: `Could not read wallet network: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (walletNetwork !== null && walletNetwork !== TESTNET_PASSPHRASE) {
    return { kind: "wrong-network", method, walletNetwork };
  }

  // 2. Build
  let account: Account;
  try {
    account = await server.getAccount(signer.address);
  } catch (err) {
    if (isAccountMissing(err)) {
      return { kind: "unfunded", method, address: signer.address, friendbotUrl: friendbotUrl(signer.address) };
    }
    return { kind: "failed", method, detail: err instanceof Error ? err.message : String(err) };
  }
  const tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE })
    .addOperation(args.operation)
    .setTimeout(120)
    .build();

  // 3. Simulate
  let sim: rpc.Api.SimulateTransactionResponse;
  try {
    sim = await server.simulateTransaction(tx);
  } catch (err) {
    return { kind: "failed", method, detail: `Soroban RPC unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (rpc.Api.isSimulationError(sim)) {
    return classifySimulationError(method, sim.error);
  }

  // 4. Prepare (adds soroban auth + resource fees)
  let prepared: Transaction;
  try {
    prepared = await server.prepareTransaction(tx);
  } catch (err) {
    return classifySimulationError(method, err instanceof Error ? err.message : String(err));
  }

  // 5. Sign
  const signed = await signer.sign(prepared.toXDR(), TESTNET_PASSPHRASE);
  if ("rejected" in signed) {
    return { kind: "user-rejected", method, detail: signed.message };
  }
  let signedTx: Transaction;
  try {
    signedTx = TransactionBuilder.fromXDR(signed.signedXdr, TESTNET_PASSPHRASE) as Transaction;
  } catch {
    return { kind: "failed", method, detail: "Wallet returned an unreadable signed transaction." };
  }

  // 6. Submit
  let sent: rpc.Api.SendTransactionResponse;
  try {
    sent = await server.sendTransaction(signedTx);
  } catch (err) {
    return { kind: "failed", method, detail: `Submit failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (sent.status === "ERROR") {
    const er = sent.errorResult as unknown as { result?: { type?: string } } | undefined;
    const code = er?.result?.type ?? "unknown";
    if (/insufficient/i.test(code)) {
      return { kind: "insufficient-balance", method, detail: code, txHash: sent.hash };
    }
    return { kind: "failed", method, detail: `Rejected by the network: ${code}`, txHash: sent.hash };
  }
  if (sent.status === "TRY_AGAIN_LATER") {
    return { kind: "failed", method, detail: "Network busy (TRY_AGAIN_LATER). Try again in a few seconds." };
  }

  // 7. Poll
  const maxPolls = args.maxPolls ?? 40;
  for (let i = 0; i < maxPolls; i++) {
    const res = await server.getTransaction(sent.hash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      let returnValue: unknown = null;
      try {
        if (res.returnValue) returnValue = scValToNative(res.returnValue);
      } catch {
        returnValue = null;
      }
      return { kind: "success", method, txHash: sent.hash, returnValue, overrideUsed: Boolean(args.overrideUsed) };
    }
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
      return { kind: "failed", method, detail: "Transaction failed on ledger after submission.", txHash: sent.hash };
    }
    await new Promise((r) => setTimeout(r, args.pollIntervalMs ?? 1500));
  }
  return { kind: "failed", method, detail: "Timed out waiting for the transaction to be included.", txHash: sent.hash };
}

function rejectedMessage(err: unknown): string {
  if (!err) return "Signature request was declined.";
  if (typeof err === "string") return err;
  if (typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return "Signature request was declined.";
}

/** Minimal shape of the Freighter API functions this adapter uses (lets tests mock Freighter). */
export interface FreighterLike {
  getNetwork(): Promise<{ network: string; networkPassphrase: string; error?: unknown }>;
  signTransaction(
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string }
  ): Promise<{ signedTxXdr: string; signerAddress: string; error?: unknown }>;
}

export function createFreighterSigner(address: string, api: FreighterLike): TxSigner {
  return {
    kind: "freighter",
    address,
    async getNetworkPassphrase() {
      const n = await api.getNetwork();
      if (n.error) throw new Error(rejectedMessage(n.error));
      return n.networkPassphrase || null;
    },
    async sign(xdr, networkPassphrase) {
      try {
        const res = await api.signTransaction(xdr, { networkPassphrase, address });
        if (res.error || !res.signedTxXdr) return { rejected: true, message: rejectedMessage(res.error) };
        return { signedXdr: res.signedTxXdr };
      } catch (err) {
        return { rejected: true, message: rejectedMessage(err) };
      }
    },
  };
}

/** Local keypair signer used by scripts and tests. Proves the same path without the extension. */
export function createKeypairSigner(kp: Keypair): TxSigner {
  return {
    kind: "keypair",
    address: kp.publicKey(),
    async getNetworkPassphrase() {
      return TESTNET_PASSPHRASE;
    },
    async sign(xdr, networkPassphrase) {
      const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase) as Transaction;
      tx.sign(kp);
      return { signedXdr: tx.toXDR() };
    },
  };
}
