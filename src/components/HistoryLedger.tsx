import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ExternalLink, RefreshCw } from "lucide-react";
import { shortAddr, type HistoryAnalysis, type PaymentRecord } from "../lib/detector";
import { type DataMode } from "../lib/horizon";
import { explorerTxUrl } from "../lib/snapshot";
import { Button } from "./ui/button";

interface HistoryLedgerProps {
  readonly account: string;
  readonly mode: DataMode;
  readonly latencyMs: number;
  readonly loading: boolean;
  readonly notice?: string;
  readonly payments: readonly PaymentRecord[];
  readonly analysis: HistoryAnalysis;
  readonly onRefreshLive: () => void;
  readonly onInspectAddress: (address: string) => void;
}

export function HistoryLedger({
  account,
  mode,
  latencyMs,
  loading,
  notice,
  payments,
  analysis,
  onRefreshLive,
  onInspectAddress,
}: HistoryLedgerProps) {
  const dustByTx = new Map(analysis.dustFlags.map((d) => [d.payment.txHash, d]));

  const modeLabel =
    mode === "live"
      ? `Live Horizon + Soroban (${latencyMs} ms)`
      : mode === "hybrid"
        ? `Live Horizon + cached trusted list (${latencyMs} ms)`
        : "Verified testnet snapshot (evidence/testnet-proof.json)";

  return (
    <section
      aria-labelledby="history-heading"
      className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="history-heading" className="text-2xl leading-tight">
            Horizon payment history and dust scan
          </h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Account{" "}
            <span className="font-mono-addr text-[var(--ink)]">{shortAddr(account, 8, 6)}</span>
            {" — "}
            {modeLabel}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={onRefreshLive}
          disabled={loading}
          className="self-start sm:self-auto"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          {loading ? "Fetching Horizon…" : "Run it live"}
        </Button>
      </div>

      {notice && (
        <p
          role="status"
          className="mt-3 rounded-lg bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text)]"
        >
          {notice}
        </p>
      )}

      {analysis.dustFlags.length > 0 && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-[var(--danger-line)] bg-[var(--danger-surface)] p-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--danger)]"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[var(--danger)]">
                {analysis.dustFlags.length} address-poisoning dust payment detected in history
              </p>
              {analysis.dustFlags.map((flag) => (
                <div key={flag.payment.txHash} className="mt-1.5 text-sm text-[var(--text)]">
                  <p>{flag.reason}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => onInspectAddress(flag.payment.from)}
                    >
                      Test this poisoned address in guard
                    </Button>
                    <a
                      href={explorerTxUrl(flag.payment.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-[var(--accent)] underline underline-offset-2"
                    >
                      View dust tx on Stellar Expert
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {payments.length === 0 ? (
        <p className="mt-5 text-sm text-[var(--text-muted)]">
          No classic payment records found for this account on Horizon Testnet.
        </p>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] text-xs font-medium text-[var(--text-muted)]">
                <th className="py-2.5 pr-4">Direction</th>
                <th className="py-2.5 pr-4">Counterparty</th>
                <th className="py-2.5 pr-4">Amount</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 text-right">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {payments.map((p) => {
                const outgoing = p.from === account;
                const counterparty = outgoing ? p.to : p.from;
                const dustFlag = dustByTx.get(p.txHash);
                const trusted = analysis.knownPayees.find((k) => k.address === counterparty);

                return (
                  <tr
                    key={p.id}
                    className={dustFlag ? "bg-[var(--danger-surface)]" : "bg-transparent"}
                  >
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)]">
                        {outgoing ? (
                          <ArrowUpRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                        ) : (
                          <ArrowDownLeft className="h-4 w-4 text-[var(--danger)]" aria-hidden="true" />
                        )}
                        {outgoing ? "Sent" : "Received"}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <button
                        type="button"
                        onClick={() => onInspectAddress(counterparty)}
                        className="font-mono-addr text-left text-xs text-[var(--ink)] underline decoration-[var(--line-strong)] underline-offset-2 hover:text-[var(--accent)]"
                        title="Check this address in the pre-send guard"
                      >
                        {shortAddr(counterparty, 8, 6)}
                      </button>
                      {trusted && (
                        <span className="ml-2 text-xs text-[var(--text-muted)]">
                          {trusted.label}
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4 tabular-nums whitespace-nowrap font-medium text-[var(--ink)]">
                      {Number(p.amount).toLocaleString(undefined, {
                        maximumFractionDigits: 4,
                      })}{" "}
                      {p.assetCode}
                    </td>
                    <td className="py-3 pr-4">
                      {dustFlag ? (
                        <span className="inline-flex items-center gap-1 rounded bg-[var(--danger)] px-2 py-0.5 text-xs font-semibold text-white">
                          Poisoning dust (mimics {dustFlag.impersonatedPayee.label})
                        </span>
                      ) : trusted?.source === "on-chain" ? (
                        <span className="text-xs font-medium text-[var(--safe)]">
                          Trusted on-chain
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">Recorded</span>
                      )}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <a
                        href={explorerTxUrl(p.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono-addr inline-flex items-center gap-1 text-xs text-[var(--accent)] underline underline-offset-2"
                      >
                        {shortAddr(p.txHash, 4, 4)}
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
