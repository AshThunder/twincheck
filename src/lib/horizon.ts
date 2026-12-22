import {
  analyzeHistory,
  type HistoryAnalysis,
  type PaymentRecord,
  type TrustedPayee,
} from "./detector";
import {
  DEMO_VICTIM_ADDRESS,
  HORIZON_URL,
  SNAPSHOT_PAYMENTS,
  SNAPSHOT_TRUSTED_PAYEES,
} from "./snapshot";

export type DataMode = "live" | "hybrid" | "snapshot";

export interface LoadedAccountData {
  readonly mode: DataMode;
  readonly latencyMs: number;
  readonly payments: readonly PaymentRecord[];
  readonly trustedPayees: readonly TrustedPayee[];
  readonly analysis: HistoryAnalysis;
  readonly notice?: string;
}

interface HorizonPaymentItem {
  id: string;
  type: string;
  created_at: string;
  transaction_hash: string;
  from?: string;
  to?: string;
  amount?: string;
  asset_type?: string;
  asset_code?: string;
}

export async function fetchHorizonPayments(
  account: string,
  options: { horizonUrl?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<PaymentRecord[]> {
  const horizonUrl = options.horizonUrl ?? HORIZON_URL;
  const timeoutMs = options.timeoutMs ?? 2000;
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(
      `${horizonUrl}/accounts/${encodeURIComponent(account)}/payments?order=desc&limit=40`,
      { signal: controller.signal }
    );
    if (!res.ok) {
      throw new Error(`Horizon returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as { _embedded?: { records?: HorizonPaymentItem[] } };
    const records = json._embedded?.records ?? [];
    return records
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
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 3-mode automatic fallback chain (playbook 10 §1):
 * - live:     Horizon Testnet + Soroban RPC both succeeded within timeout.
 * - hybrid:   Horizon live succeeded, on-chain trusted list fell back to snapshot.
 * - snapshot: Horizon timed out or failed; serves verified evidence/testnet-proof.json snapshot.
 */
export async function loadAccountWithFallback(
  account: string,
  options: {
    fetchTrusted?: (account: string) => Promise<TrustedPayee[]>;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    horizonUrl?: string;
  } = {}
): Promise<LoadedAccountData> {
  const started = Date.now();
  const isDemoAccount = account === DEMO_VICTIM_ADDRESS;
  const timeoutMs = options.timeoutMs ?? 2000;

  let payments: readonly PaymentRecord[] | null = null;
  let horizonError: string | null = null;

  try {
    payments = await fetchHorizonPayments(account, {
      horizonUrl: options.horizonUrl,
      timeoutMs,
      fetchImpl: options.fetchImpl,
    });
  } catch (err) {
    horizonError = err instanceof Error ? err.message : "Horizon unreachable";
  }

  let trusted: readonly TrustedPayee[] | null = null;
  if (options.fetchTrusted) {
    try {
      trusted = await Promise.race([
        options.fetchTrusted(account),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Soroban RPC timeout")), timeoutMs)
        ),
      ]);
    } catch {
      trusted = null;
    }
  }

  const latencyMs = Date.now() - started;

  if (payments !== null && trusted !== null) {
    return {
      mode: "live",
      latencyMs,
      payments,
      trustedPayees: trusted,
      analysis: analyzeHistory(account, payments, trusted),
    };
  }

  if (payments !== null) {
    const fallbackTrusted = isDemoAccount ? SNAPSHOT_TRUSTED_PAYEES : [];
    return {
      mode: "hybrid",
      latencyMs,
      payments,
      trustedPayees: fallbackTrusted,
      analysis: analyzeHistory(account, payments, fallbackTrusted),
      notice: "Live Horizon history loaded; on-chain trusted list served from cached testnet snapshot.",
    };
  }

  if (isDemoAccount) {
    return {
      mode: "snapshot",
      latencyMs,
      payments: SNAPSHOT_PAYMENTS,
      trustedPayees: SNAPSHOT_TRUSTED_PAYEES,
      analysis: analyzeHistory(account, SNAPSHOT_PAYMENTS, SNAPSHOT_TRUSTED_PAYEES),
      notice: `Horizon Testnet unavailable (${horizonError ?? "timeout"}); showing verified testnet snapshot from evidence/testnet-proof.json.`,
    };
  }

  return {
    mode: "snapshot",
    latencyMs,
    payments: [],
    trustedPayees: [],
    analysis: analyzeHistory(account, [], []),
    notice: `Could not reach Horizon Testnet (${horizonError ?? "timeout"}). Retry when online.`,
  };
}
