import { describe, expect, it } from "vitest";
import { loadAccountWithFallback } from "../src/lib/horizon";
import proof from "../evidence/testnet-proof.json";

describe("3-mode demo fallback chain", () => {
  it("returns snapshot mode when Horizon fails for the demo account", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("Simulated network outage");
    };
    const res = await loadAccountWithFallback(proof.accounts.victim, {
      fetchImpl: failingFetch,
      timeoutMs: 200,
    });
    expect(res.mode).toBe("snapshot");
    expect(res.payments.length).toBeGreaterThan(0);
    expect(res.analysis.dustFlags.length).toBe(1);
    expect(res.notice).toContain("evidence/testnet-proof.json");
  });

  it("returns live mode when both Horizon and Soroban trusted list succeed", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          _embedded: {
            records: proof.horizonPaymentsSnapshot.map((p) => ({
              id: p.id,
              type: "payment",
              created_at: p.createdAt,
              transaction_hash: p.txHash,
              from: p.from,
              to: p.to,
              amount: p.amount,
              asset_type: "native",
            })),
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const res = await loadAccountWithFallback(proof.accounts.victim, {
      fetchImpl: mockFetch,
      fetchTrusted: async () =>
        proof.accounts.trustedPayees.map((t) => ({
          address: t.address,
          label: t.label,
          source: "on-chain" as const,
        })),
      timeoutMs: 500,
    });
    expect(res.mode).toBe("live");
    expect(res.analysis.dustFlags.length).toBe(1);
  });

  it("returns hybrid mode when Horizon succeeds and Soroban RPC times out", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          _embedded: {
            records: proof.horizonPaymentsSnapshot.map((p) => ({
              id: p.id,
              type: "payment",
              created_at: p.createdAt,
              transaction_hash: p.txHash,
              from: p.from,
              to: p.to,
              amount: p.amount,
              asset_type: "native",
            })),
          },
        }),
        { status: 200 }
      );

    const res = await loadAccountWithFallback(proof.accounts.victim, {
      fetchImpl: mockFetch,
      fetchTrusted: async () => {
        throw new Error("RPC down");
      },
      timeoutMs: 200,
    });
    expect(res.mode).toBe("hybrid");
    expect(res.trustedPayees.length).toBe(3);
  });
});
