import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  analyzeHistory,
  checkRecipient,
  shortAddr,
} from "./lib/detector";
import { loadAccountWithFallback, type DataMode } from "./lib/horizon";
import {
  CONTRACT_ID,
  DEMO_POISONED_ADDRESS,
  DEMO_REAL_ADA_ADDRESS,
  DEMO_VICTIM_ADDRESS,
  SNAPSHOT_PAYMENTS,
  SNAPSHOT_TRUSTED_PAYEES,
  TESTNET_PROOF,
  explorerAccountUrl,
  explorerContractUrl,
  explorerTxUrl,
} from "./lib/snapshot";
import {
  fetchOnChainTrustedPayees,
  simulateGuardedSendOnChain,
  type OnChainSimulationResult,
} from "./lib/stellar";
import { connectFreighter, freighterApi } from "./lib/wallet";
import { SignedWalletPanel } from "./components/SignedWalletPanel";
import { AddressDiff } from "./components/AddressDiff";
import { HistoryLedger } from "./components/HistoryLedger";
import { ProofCard } from "./components/ProofCard";
import { Button } from "./components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./components/ui/collapsible";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";

const SAMPLE_UNRELATED =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

export function App() {
  const [account, setAccount] = useState<string>(DEMO_VICTIM_ADDRESS);
  const [walletNotice, setWalletNotice] = useState<string | null>(null);
  const [connectingWallet, setConnectingWallet] = useState(false);
  const [walletConnected, setWalletConnected] = useState(true);

  // Instant 0ms cached snapshot state (Harvo pattern), upgraded automatically by live Horizon + Soroban
  const [mode, setMode] = useState<DataMode>("snapshot");
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [historyNotice, setHistoryNotice] = useState<string | undefined>(undefined);
  const [payments, setPayments] = useState(SNAPSHOT_PAYMENTS);
  const [trustedPayees, setTrustedPayees] = useState(SNAPSHOT_TRUSTED_PAYEES);

  // Pre-send recipient check state (defaults to the poisoned look-alike so judges see the stop immediately)
  const [recipient, setRecipient] = useState<string>(DEMO_POISONED_ADDRESS);
  const [amountXlm, setAmountXlm] = useState<string>("120");
  const [simulating, setSimulating] = useState<boolean>(false);
  const [simResult, setSimResult] = useState<OnChainSimulationResult | null>(null);
  const [overrideOpen, setOverrideOpen] = useState<boolean>(false);
  const [overrideAck, setOverrideAck] = useState<boolean>(false);

  const checkSectionRef = useRef<HTMLElement | null>(null);

  const analysis = useMemo(
    () => analyzeHistory(account, payments, trustedPayees),
    [account, payments, trustedPayees]
  );

  const verdict = useMemo(
    () => checkRecipient(recipient, analysis),
    [recipient, analysis]
  );

  async function refreshAccount(targetAccount: string) {
    setLoadingHistory(true);
    const loaded = await loadAccountWithFallback(targetAccount, {
      fetchTrusted: fetchOnChainTrustedPayees,
      timeoutMs: 3500,
    });
    setMode(loaded.mode);
    setLatencyMs(loaded.latencyMs);
    setPayments(loaded.payments);
    setTrustedPayees(loaded.trustedPayees);
    setHistoryNotice(loaded.notice);
    setLoadingHistory(false);
  }

  useEffect(() => {
    void refreshAccount(account);
  }, [account]);

  async function handleConnectFreighter() {
    setConnectingWallet(true);
    setWalletNotice(null);
    try {
      const conn = await connectFreighter();
      setAccount(conn.address);
      setWalletConnected(true);
      setSimResult(null);
      setWalletNotice(`Connected Freighter account ${shortAddr(conn.address, 6, 6)}.`);
    } catch (err) {
      setWalletNotice(
        err instanceof Error
          ? `Freighter not available (${err.message}). Continuing with seeded Stellar Testnet demo account.`
          : "Freighter not available. Continuing with seeded Stellar Testnet demo account."
      );
    } finally {
      setConnectingWallet(false);
    }
  }

  async function handleTestOnChain(allowLookalike = false) {
    setSimulating(true);
    setSimResult(null);
    const parsed = Number.parseFloat(amountXlm);
    const amount = Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
    const res = await simulateGuardedSendOnChain({
      sender: account,
      recipient: recipient.trim(),
      amountXlm: amount,
      allowLookalike,
    });
    setSimResult(res);
    setSimulating(false);
  }

  function jumpToCheck(nextRecipient: string) {
    setRecipient(nextRecipient);
    setSimResult(null);
    setOverrideOpen(false);
    setOverrideAck(false);
    checkSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="border-b border-[var(--line)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[var(--ink)] text-white"
              aria-hidden="true"
            >
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span className="font-semibold tracking-tight text-[var(--ink)] text-lg">
              TwinCheck
            </span>
            <span className="hidden text-sm text-[var(--text-muted)] sm:inline">
              Stellar Testnet address-poisoning guard
            </span>
          </div>

          <div className="flex items-center gap-2">
            {account !== DEMO_VICTIM_ADDRESS && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAccount(DEMO_VICTIM_ADDRESS);
                  setWalletConnected(false);
                  setWalletNotice(null);
                  setSimResult(null);
                }}
              >
                Use seeded demo account
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleConnectFreighter}
              disabled={connectingWallet}
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              {connectingWallet ? "Connecting…" : "Connect Freighter"}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6 sm:py-12">
        {walletNotice && (
          <p
            role="status"
            className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--text)]"
          >
            {walletNotice}
          </p>
        )}

        {/* Asymmetric 2-column split hero with live proof on the right */}
        <section
          aria-labelledby="hero-heading"
          className="grid gap-8 lg:grid-cols-[1.05fr_1fr] lg:items-start lg:gap-10"
        >
          <div className="pt-1">
            <h1
              id="hero-heading"
              className="text-4xl leading-[1.05] sm:text-5xl lg:text-[3.35rem]"
            >
              Catch the <span className="twin-bracket">look-alike</span> before you sign.
            </h1>
            <p className="mt-5 max-w-[54ch] text-base sm:text-lg text-[var(--text-muted)]">
              Address-poisoning attackers send tiny dust payments from vanity addresses that copy
              the first and last characters of someone you already paid. TwinCheck scans your
              Stellar Horizon history and enforces an on-chain Soroban stop before any funds move.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                size="lg"
                onClick={() => jumpToCheck(DEMO_POISONED_ADDRESS)}
              >
                Test the poisoned address
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={() => refreshAccount(account)}
                disabled={loadingHistory}
              >
                {loadingHistory ? "Scanning Horizon…" : "Run live Horizon scan"}
              </Button>
            </div>

            <p className="mt-3 text-sm text-[var(--text-muted)]">
              Read-only to inspect. No wallet or sign-up needed to test the seeded Stellar Testnet
              attack below.
            </p>
          </div>

          <ProofCard />
        </section>

        {/* Core interactive flow: pre-send recipient check + live Soroban refusal test */}
        <section
          ref={checkSectionRef}
          aria-labelledby="check-heading"
          className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-7"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 id="check-heading" className="text-2xl sm:text-3xl leading-tight">
                Pre-send recipient check
              </h2>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Checks any Stellar account against{" "}
                <span className="tabular-nums font-medium text-[var(--ink)]">
                  {analysis.knownPayees.length}
                </span>{" "}
                known payees from Horizon history and the deployed Soroban contract.
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="Quick test addresses">
            <Button
              type="button"
              variant={recipient === DEMO_POISONED_ADDRESS ? "danger" : "secondary"}
              size="sm"
              onClick={() => {
                setRecipient(DEMO_POISONED_ADDRESS);
                setSimResult(null);
                setOverrideAck(false);
              }}
            >
              Paste poisoned look-alike ({shortAddr(DEMO_POISONED_ADDRESS, 4, 3)})
            </Button>
            <Button
              type="button"
              variant={recipient === DEMO_REAL_ADA_ADDRESS ? "primary" : "secondary"}
              size="sm"
              onClick={() => {
                setRecipient(DEMO_REAL_ADA_ADDRESS);
                setSimResult(null);
                setOverrideAck(false);
              }}
            >
              Paste real Ada Studio ({shortAddr(DEMO_REAL_ADA_ADDRESS, 4, 3)})
            </Button>
            <Button
              type="button"
              variant={recipient === SAMPLE_UNRELATED ? "primary" : "secondary"}
              size="sm"
              onClick={() => {
                setRecipient(SAMPLE_UNRELATED);
                setSimResult(null);
                setOverrideAck(false);
              }}
            >
              Paste unrelated address
            </Button>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-[1fr_160px]">
            <div>
              <Label htmlFor="recipient-input">Recipient Stellar address</Label>
              <Input
                id="recipient-input"
                type="text"
                spellCheck={false}
                autoComplete="off"
                value={recipient}
                onChange={(e) => {
                  setRecipient(e.target.value);
                  setSimResult(null);
                  setOverrideAck(false);
                }}
                placeholder="G…"
                className="font-mono-addr"
              />
            </div>
            <div>
              <Label htmlFor="amount-input">Amount (XLM)</Label>
              <Input
                id="amount-input"
                type="number"
                inputMode="decimal"
                min="0.0001"
                step="any"
                value={amountXlm}
                onChange={(e) => {
                  setAmountXlm(e.target.value);
                  setSimResult(null);
                }}
                className="tabular-nums"
              />
            </div>
          </div>

          {/* Verdict panel */}
          <div className="mt-6">
            {verdict.kind === "lookalike-blocked" && verdict.comparison && verdict.matchedPayee && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--danger-line)] bg-[var(--danger-surface)] p-5"
              >
                <div className="flex items-start gap-3">
                  <ShieldAlert
                    className="mt-0.5 h-6 w-6 shrink-0 text-[var(--danger)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-sans text-lg font-semibold text-[var(--danger)]">
                      {verdict.headline}
                    </h3>
                    <p className="mt-1 text-sm text-[var(--text)]">{verdict.detail}</p>

                    <div className="mt-4">
                      <AddressDiff
                        candidateLabel="You pasted (look-alike — blocked)"
                        targetLabel={`Real ${verdict.matchedPayee.label} (from your trusted list)`}
                        comparison={verdict.comparison}
                      />
                    </div>

                    <div className="mt-5 flex flex-wrap items-center gap-3">
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => {
                          setRecipient(verdict.matchedPayee!.address);
                          setSimResult(null);
                        }}
                      >
                        Switch to real {verdict.matchedPayee.label}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => handleTestOnChain(false)}
                        disabled={simulating}
                      >
                        {simulating
                          ? "Simulating on Soroban Testnet…"
                          : "Test on-chain refusal (guarded_send)"}
                      </Button>
                    </div>

                    <Collapsible
                      open={overrideOpen}
                      onOpenChange={setOverrideOpen}
                      className="mt-4 pt-3 border-t border-[var(--danger-line)]"
                    >
                      <CollapsibleTrigger className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--ink)]">
                        <ChevronDown
                          className={`h-4 w-4 transition-transform duration-150 ${
                            overrideOpen ? "rotate-180" : ""
                          }`}
                          aria-hidden="true"
                        />
                        Need to override? (Rare legitimate collision)
                      </CollapsibleTrigger>
                      <CollapsibleContent className="mt-2 space-y-3 text-sm text-[var(--text)]">
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={overrideAck}
                            onChange={(e) => setOverrideAck(e.target.checked)}
                            className="mt-1 h-4 w-4"
                          />
                          <span>
                            I verified all 56 characters out-of-band and want to pass{" "}
                            <code className="font-mono-addr">allow_lookalike = true</code> to the
                            contract.
                          </span>
                        </label>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!overrideAck || simulating}
                          onClick={() => handleTestOnChain(true)}
                        >
                          Simulate explicit override on Soroban
                        </Button>
                      </CollapsibleContent>
                    </Collapsible>
                  </div>
                </div>
              </div>
            )}

            {(verdict.kind === "trusted" || verdict.kind === "known-payee") && (
              <div
                role="status"
                className="rounded-xl border border-[var(--safe-line)] bg-[var(--safe-surface)] p-5"
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    className="mt-0.5 h-6 w-6 shrink-0 text-[var(--safe)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-sans text-lg font-semibold text-[var(--safe)]">
                      {verdict.headline}
                    </h3>
                    <p className="mt-1 text-sm text-[var(--text)]">{verdict.detail}</p>
                    <p className="font-mono-addr mt-2 break-all text-xs text-[var(--ink)]">
                      {verdict.recipient}
                    </p>
                    <div className="mt-4">
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => handleTestOnChain(false)}
                        disabled={simulating}
                      >
                        {simulating
                          ? "Simulating on Soroban Testnet…"
                          : "Simulate guarded_send on Soroban Testnet"}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {(verdict.kind === "new-address" ||
              verdict.kind === "self" ||
              verdict.kind === "invalid") && (
              <div
                role="status"
                className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-5"
              >
                <h3 className="font-sans text-base font-semibold text-[var(--ink)]">
                  {verdict.headline}
                </h3>
                <p className="mt-1 text-sm text-[var(--text-muted)]">{verdict.detail}</p>
                {verdict.kind === "new-address" && (
                  <div className="mt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => handleTestOnChain(false)}
                      disabled={simulating}
                    >
                      {simulating
                        ? "Simulating on Soroban Testnet…"
                        : "Simulate guarded_send on Soroban Testnet"}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {simResult && (
              <div
                role="status"
                className={`mt-4 rounded-lg border p-4 text-sm ${
                  simResult.status === "refused-lookalike"
                    ? "border-[var(--danger-line)] bg-[var(--danger-surface)]"
                    : simResult.status === "allowed"
                      ? "border-[var(--safe-line)] bg-[var(--safe-surface)]"
                      : "border-[var(--line)] bg-[var(--surface-subtle)]"
                }`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-[var(--ink)]">{simResult.headline}</p>
                  <span className="tabular-nums text-xs text-[var(--text-muted)]">
                    Soroban RPC response in {simResult.latencyMs} ms
                  </span>
                </div>
                {simResult.rawError && (
                  <p className="font-mono-addr mt-1.5 break-all text-xs text-[var(--danger)]">
                    {simResult.rawError}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        {walletConnected && (
          <SignedWalletPanel
            address={account}
            recipient={recipient}
            amountXlm={amountXlm}
            verdict={verdict}
            overrideAck={overrideAck}
            freighter={freighterApi}
            onChanged={() => void refreshAccount(account)}
          />
        )}

        {/* Horizon payment history + dust poisoning flags */}
        <HistoryLedger
          account={account}
          mode={mode}
          latencyMs={latencyMs}
          loading={loadingHistory}
          notice={historyNotice}
          payments={payments}
          analysis={analysis}
          onRefreshLive={() => void refreshAccount(account)}
          onInspectAddress={jumpToCheck}
        />

        {/* Evidence and honest scope */}
        <section
          aria-labelledby="evidence-heading"
          className="grid gap-6 lg:grid-cols-[1.2fr_1fr]"
        >
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6">
            <h2 id="evidence-heading" className="text-2xl leading-tight">
              Verifiable Stellar Testnet receipts
            </h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Every hash below is stored in{" "}
              <code className="font-mono-addr text-xs text-[var(--ink)]">
                evidence/testnet-proof.json
              </code>{" "}
              and links directly to Stellar Expert.
            </p>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Soroban guard contract</span>
                <a
                  href={explorerContractUrl(CONTRACT_ID)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono-addr inline-flex items-center gap-1 text-[var(--accent)] underline underline-offset-2"
                >
                  {shortAddr(CONTRACT_ID, 8, 6)}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Seeded victim account</span>
                <a
                  href={explorerAccountUrl(DEMO_VICTIM_ADDRESS)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono-addr inline-flex items-center gap-1 text-[var(--accent)] underline underline-offset-2"
                >
                  {shortAddr(DEMO_VICTIM_ADDRESS, 8, 6)}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Dust-poisoning attack tx (0.0001 XLM)</span>
                <a
                  href={explorerTxUrl(TESTNET_PROOF.transactions.dustPoisoningAttack.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono-addr inline-flex items-center gap-1 text-[var(--accent)] underline underline-offset-2"
                >
                  {shortAddr(TESTNET_PROOF.transactions.dustPoisoningAttack.txHash, 8, 6)}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">On-chain blocked attempt receipt</span>
                <a
                  href={explorerTxUrl(TESTNET_PROOF.transactions.blockedAttemptReceipt.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono-addr inline-flex items-center gap-1 text-[var(--accent)] underline underline-offset-2"
                >
                  {shortAddr(TESTNET_PROOF.transactions.blockedAttemptReceipt.txHash, 8, 6)}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Clean guarded_send to Ada Studio (25 XLM)</span>
                <a
                  href={explorerTxUrl(TESTNET_PROOF.transactions.cleanGuardedSend.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono-addr inline-flex items-center gap-1 text-[var(--accent)] underline underline-offset-2"
                >
                  {shortAddr(TESTNET_PROOF.transactions.cleanGuardedSend.txHash, 8, 6)}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-5 sm:p-6">
            <h2 className="text-2xl leading-tight">What is live vs cached</h2>
            <ul className="mt-3 space-y-2.5 text-sm text-[var(--text)]">
              <li>
                <strong>Live on Stellar Testnet:</strong> Horizon payment scan, Soroban{" "}
                <code className="font-mono-addr text-xs">get_trusted</code>, and{" "}
                <code className="font-mono-addr text-xs">guarded_send</code> attack refusal
                simulation run directly against public testnet endpoints.
              </li>
              <li>
                <strong>Fallback snapshot:</strong> If Horizon or Soroban RPC times out, the app
                serves the captured testnet state from{" "}
                <code className="font-mono-addr text-xs">evidence/testnet-proof.json</code> with a{" "}
                <strong>Run it live</strong> button.
              </li>
              <li>
                <strong>Honest limitation:</strong> History-based matching protects repeat payees
                and registered addresses; it cannot catch a wrong address on a first-ever payment.
              </li>
            </ul>
          </div>
        </section>
      </main>

      <footer className="mt-12 border-t border-[var(--line)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-[var(--text-muted)] sm:px-6">
          <span>
            TwinCheck — MIT License. Built for Stellar Hacks: Full Orbit on Stellar Testnet.
          </span>
          <span>
            Type: Newsreader, IBM Plex Sans, IBM Plex Mono (SIL OFL). Icons: Lucide (ISC).
          </span>
        </div>
      </footer>
    </div>
  );
}
