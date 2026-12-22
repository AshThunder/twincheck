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
import type { TrustedPayee } from "./detector";
import { CONTRACT_ID, RPC_URL } from "./snapshot";

const NATIVE_XLM_SAC_TESTNET = Asset.native().contractId(Networks.TESTNET);

export interface OnChainSimulationResult {
  readonly status: "refused-lookalike" | "allowed" | "error";
  readonly headline: string;
  readonly rawError?: string;
  readonly latencyMs: number;
  readonly contractId: string;
}

export async function fetchOnChainTrustedPayees(owner: string): Promise<TrustedPayee[]> {
  const server = new rpc.Server(RPC_URL);
  const contract = new Contract(CONTRACT_ID);
  const acct = await server.getAccount(owner);
  const tx = new TransactionBuilder(acct, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call("get_trusted", new Address(owner).toScVal()))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error("get_trusted simulation failed");
  }
  const raw = scValToNative(sim.result.retval) as Array<{
    address: string;
    label: string;
  }>;
  return raw.map((item) => ({
    address: item.address,
    label: item.label,
    source: "on-chain" as const,
  }));
}

/**
 * Live read-only Soroban simulation of `guarded_send` on Stellar Testnet.
 * Proves that the deployed contract refuses look-alike addresses with Error(Contract, #5)
 * before any funds can move.
 */
export async function simulateGuardedSendOnChain(args: {
  sender: string;
  recipient: string;
  amountXlm: number;
  allowLookalike?: boolean;
}): Promise<OnChainSimulationResult> {
  const started = Date.now();
  try {
    const server = new rpc.Server(RPC_URL);
    const contract = new Contract(CONTRACT_ID);
    const acct = await server.getAccount(args.sender);
    const stroops = BigInt(Math.max(1, Math.round(args.amountXlm * 1e7)));

    const tx = new TransactionBuilder(acct, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        contract.call(
          "guarded_send",
          new Address(args.sender).toScVal(),
          new Address(NATIVE_XLM_SAC_TESTNET).toScVal(),
          new Address(args.recipient).toScVal(),
          nativeToScVal(stroops, { type: "i128" }),
          nativeToScVal(Boolean(args.allowLookalike), { type: "bool" })
        )
      )
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    const latencyMs = Date.now() - started;

    if (rpc.Api.isSimulationError(sim)) {
      if (sim.error.includes("Error(Contract, #5)")) {
        return {
          status: "refused-lookalike",
          headline: "REFUSED on-chain by twincheck-guard (Error #5: LookalikeBlocked)",
          rawError: sim.error,
          latencyMs,
          contractId: CONTRACT_ID,
        };
      }
      return {
        status: "error",
        headline: "Soroban simulation returned an error",
        rawError: sim.error,
        latencyMs,
        contractId: CONTRACT_ID,
      };
    }

    return {
      status: "allowed",
      headline: "ALLOWED on-chain by twincheck-guard — ready to sign and submit",
      latencyMs,
      contractId: CONTRACT_ID,
    };
  } catch (err) {
    return {
      status: "error",
      headline: "Could not reach Soroban Testnet RPC",
      rawError: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - started,
      contractId: CONTRACT_ID,
    };
  }
}
