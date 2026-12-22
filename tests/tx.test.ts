import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Keypair,
  Networks,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import {
  TESTNET_PASSPHRASE,
  buildGuardedSendOp,
  buildRegisterTrustedOp,
  contractErrorCode,
  createFreighterSigner,
  createKeypairSigner,
  friendbotUrl,
  invokeSigned,
  xlmToStroops,
  type FreighterLike,
  type RpcLike,
} from "../src/lib/tx";

const SENDER = Keypair.random();
const RECIPIENT = Keypair.random().publicKey();

function simError(msg: string): rpc.Api.SimulateTransactionResponse {
  return { error: msg, id: "1", latestLedger: 1, events: [] } as unknown as rpc.Api.SimulateTransactionResponse;
}
function simOk(): rpc.Api.SimulateTransactionResponse {
  return { id: "1", latestLedger: 1, events: [], transactionData: {}, minResourceFee: "0" } as unknown as rpc.Api.SimulateTransactionResponse;
}

function fakeServer(opts: {
  missing?: boolean;
  sim?: rpc.Api.SimulateTransactionResponse;
  send?: Partial<rpc.Api.SendTransactionResponse>;
  get?: rpc.Api.GetTransactionResponse[];
} = {}) {
  const calls: string[] = [];
  const gets = [...(opts.get ?? [])];
  const server: RpcLike = {
    async getAccount(a) {
      calls.push("getAccount");
      if (opts.missing) throw new Error(`Account not found: ${a}`);
      return new Account(a, "1");
    },
    async simulateTransaction(tx) { void tx;
      calls.push("simulate");
      return opts.sim ?? simOk();
    },
    async prepareTransaction(tx) { void tx;
      calls.push("prepare");
      return tx;
    },
    async sendTransaction() {
      calls.push("send");
      return { status: "PENDING", hash: "abc123", latestLedger: 1, latestLedgerCloseTime: 0, ...(opts.send ?? {}) } as rpc.Api.SendTransactionResponse;
    },
    async getTransaction() {
      calls.push("get");
      return gets.shift() ?? ({ status: rpc.Api.GetTransactionStatus.SUCCESS } as rpc.Api.GetTransactionResponse);
    },
  };
  return { server, calls };
}

const op = () =>
  buildGuardedSendOp({ sender: SENDER.publicKey(), recipient: RECIPIENT, stroops: 10_000_000n, allowLookalike: false });

describe("helpers", () => {
  it("converts XLM to stroops exactly and rejects bad input", () => {
    expect(xlmToStroops("1")).toBe(10_000_000n);
    expect(xlmToStroops("0.0000001")).toBe(1n);
    expect(xlmToStroops("12.5")).toBe(125_000_000n);
    expect(xlmToStroops("0")).toBeNull();
    expect(xlmToStroops("-3")).toBeNull();
    expect(xlmToStroops("1.12345678")).toBeNull();
    expect(xlmToStroops("abc")).toBeNull();
  });

  it("builds guarded_send and register_trusted operations with the right function names", () => {
    const g = buildGuardedSendOp({ sender: SENDER.publicKey(), recipient: RECIPIENT, stroops: 5n, allowLookalike: true });
    expect((g.body as unknown as { invokeHostFunctionOp: { hostFunction: { invokeContract: { functionName: { toString(): string } } } } }).invokeHostFunctionOp.hostFunction.invokeContract.functionName.toString()).toBe("guarded_send");
    const r = buildRegisterTrustedOp({ owner: SENDER.publicKey(), payee: RECIPIENT, label: "Ada" });
    expect((r.body as unknown as { invokeHostFunctionOp: { hostFunction: { invokeContract: { functionName: { toString(): string } } } } }).invokeHostFunctionOp.hostFunction.invokeContract.functionName.toString()).toBe("register_trusted");
    expect((g.body as unknown as { type: string }).type).toBe("invokeHostFunction");
  });

  it("parses contract error codes and builds Friendbot links", () => {
    expect(contractErrorCode("HostError: Error(Contract, #5)")).toBe(5);
    expect(contractErrorCode("something else")).toBeNull();
    expect(friendbotUrl("GABC")).toBe("https://friendbot.stellar.org?addr=GABC");
  });
});

describe("invokeSigned error mapping", () => {
  it("maps contract Error #5 to lookalike-refused and never asks for a signature", async () => {
    const { server, calls } = fakeServer({ sim: simError("HostError: Error(Contract, #5)") });
    const signer = createKeypairSigner(SENDER);
    const spy = vi.spyOn(signer, "sign");
    const out = await invokeSigned({ method: "guarded_send", signer, operation: op(), server });
    expect(out.kind).toBe("lookalike-refused");
    expect(spy).not.toHaveBeenCalled();
    expect(calls).not.toContain("send");
  });

  it("maps other contract errors with their names", async () => {
    const { server } = fakeServer({ sim: simError("HostError: Error(Contract, #2)") });
    const out = await invokeSigned({
      method: "register_trusted",
      signer: createKeypairSigner(SENDER),
      operation: buildRegisterTrustedOp({ owner: SENDER.publicKey(), payee: RECIPIENT, label: "Ada" }),
      server,
    });
    expect(out).toMatchObject({ kind: "contract-error", code: 2, name: "AlreadyTrusted" });
  });

  it("maps insufficient balance from simulation", async () => {
    const { server } = fakeServer({ sim: simError("HostError: Error(Contract, #10)\n\nEvent log (newest first):\n   0: [Diagnostic Event] topics:[error, Error(Contract, #10)], data:\"balance is not sufficient to spend\"") });
    const out = await invokeSigned({ method: "guarded_send", signer: createKeypairSigner(SENDER), operation: op(), server });
    expect(out.kind).toBe("insufficient-balance");
  });

  it("maps a missing account to unfunded with a Friendbot link", async () => {
    const { server } = fakeServer({ missing: true });
    const out = await invokeSigned({ method: "guarded_send", signer: createKeypairSigner(SENDER), operation: op(), server });
    expect(out).toMatchObject({ kind: "unfunded", address: SENDER.publicKey() });
    if (out.kind === "unfunded") expect(out.friendbotUrl).toContain(SENDER.publicKey());
  });

  it("maps a wallet on another network to wrong-network before building", async () => {
    const { server, calls } = fakeServer();
    const api: FreighterLike = {
      getNetwork: async () => ({ network: "PUBLIC", networkPassphrase: Networks.PUBLIC }),
      signTransaction: vi.fn(),
    };
    const out = await invokeSigned({ method: "guarded_send", signer: createFreighterSigner(SENDER.publicKey(), api), operation: op(), server });
    expect(out).toMatchObject({ kind: "wrong-network", walletNetwork: Networks.PUBLIC });
    expect(calls).toHaveLength(0);
    expect(api.signTransaction).not.toHaveBeenCalled();
  });

  it("maps a declined Freighter signature to user-rejected and does not submit", async () => {
    const { server, calls } = fakeServer();
    const api: FreighterLike = {
      getNetwork: async () => ({ network: "TESTNET", networkPassphrase: TESTNET_PASSPHRASE }),
      signTransaction: async () => ({ signedTxXdr: "", signerAddress: "", error: { code: -4, message: "User declined access" } }),
    };
    const out = await invokeSigned({ method: "guarded_send", signer: createFreighterSigner(SENDER.publicKey(), api), operation: op(), server });
    expect(out).toMatchObject({ kind: "user-rejected", detail: "User declined access" });
    expect(calls).not.toContain("send");
  });

  it("passes the testnet passphrase and address to Freighter signTransaction", async () => {
    const { server } = fakeServer();
    const signTransaction = vi.fn(async (xdrStr: string) => {
      const tx = TransactionBuilder.fromXDR(xdrStr, TESTNET_PASSPHRASE);
      tx.sign(SENDER);
      return { signedTxXdr: tx.toXDR(), signerAddress: SENDER.publicKey() };
    });
    const api: FreighterLike = {
      getNetwork: async () => ({ network: "TESTNET", networkPassphrase: TESTNET_PASSPHRASE }),
      signTransaction,
    };
    const out = await invokeSigned({ method: "guarded_send", signer: createFreighterSigner(SENDER.publicKey(), api), operation: op(), server, pollIntervalMs: 1 });
    expect(out).toMatchObject({ kind: "success", txHash: "abc123" });
    expect(signTransaction).toHaveBeenCalledWith(expect.any(String), { networkPassphrase: TESTNET_PASSPHRASE, address: SENDER.publicKey() });
  });

  it("polls past NOT_FOUND and reports success, and reports on-ledger failure", async () => {
    const ok = fakeServer({
      get: [
        { status: rpc.Api.GetTransactionStatus.NOT_FOUND } as rpc.Api.GetTransactionResponse,
        { status: rpc.Api.GetTransactionStatus.SUCCESS } as rpc.Api.GetTransactionResponse,
      ],
    });
    const a = await invokeSigned({ method: "guarded_send", signer: createKeypairSigner(SENDER), operation: op(), server: ok.server, pollIntervalMs: 1 });
    expect(a.kind).toBe("success");
    expect(ok.calls.filter((c) => c === "get")).toHaveLength(2);

    const bad = fakeServer({ get: [{ status: rpc.Api.GetTransactionStatus.FAILED } as rpc.Api.GetTransactionResponse] });
    const b = await invokeSigned({ method: "guarded_send", signer: createKeypairSigner(SENDER), operation: op(), server: bad.server, pollIntervalMs: 1 });
    expect(b).toMatchObject({ kind: "failed", txHash: "abc123" });
  });

  it("reports a network rejection on submit", async () => {
    const { server } = fakeServer({
      send: {
        status: "ERROR",
        errorResult: { result: { type: "txBAD_AUTH" } } as unknown as xdr.TransactionResult,
      },
    });
    const out = await invokeSigned({ method: "guarded_send", signer: createKeypairSigner(SENDER), operation: op(), server });
    expect(out).toMatchObject({ kind: "failed" });
    if (out.kind === "failed") expect(out.detail).toContain("txBAD_AUTH");
  });
});
