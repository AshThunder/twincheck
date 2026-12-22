import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { isValidStellarAccount, shortAddr, type RecipientVerdict } from "../lib/detector";
import { explorerTxUrl } from "../lib/snapshot";
import {
  buildGuardedSendOp,
  buildRegisterTrustedOp,
  createFreighterSigner,
  invokeSigned,
  xlmToStroops,
  type FreighterLike,
  type InvokeOutcome,
} from "../lib/tx";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Phase = "idle" | "checking" | "signing" | "submitting";

interface SignedWalletPanelProps {
  readonly address: string;
  readonly recipient: string;
  readonly amountXlm: string;
  readonly verdict: RecipientVerdict;
  readonly overrideAck: boolean;
  readonly freighter: FreighterLike;
  readonly onChanged: () => void;
}

const PHASE_TEXT: Record<Phase, string> = {
  idle: "",
  checking: "Checking on Soroban Testnet…",
  signing: "Waiting for your Freighter signature…",
  submitting: "Submitting and waiting for the ledger…",
};

export function SignedWalletPanel({
  address,
  recipient,
  amountXlm,
  verdict,
  overrideAck,
  freighter,
  onChanged,
}: SignedWalletPanelProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [outcome, setOutcome] = useState<InvokeOutcome | null>(null);
  const [payeeAddress, setPayeeAddress] = useState("");
  const [payeeLabel, setPayeeLabel] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const busy = phase !== "idle";
  const isLookalike = verdict.kind === "lookalike-blocked";
  const canSend =
    !busy &&
    (verdict.kind === "trusted" ||
      verdict.kind === "known-payee" ||
      verdict.kind === "new-address" ||
      (isLookalike && overrideAck));

  async function run(method: "guarded_send" | "register_trusted", operation: ReturnType<typeof buildGuardedSendOp>, overrideUsed = false) {
    setOutcome(null);
    setPhase("checking");
    const signer = createFreighterSigner(address, freighter);
    // The signature prompt happens inside invokeSigned after simulation; show progress text by timing.
    const timer = setTimeout(() => setPhase("signing"), 1200);
    const result = await invokeSigned({ method, signer, operation, overrideUsed });
    clearTimeout(timer);
    setPhase("idle");
    setOutcome(result);
    if (result.kind === "success") onChanged();
  }

  function handleSend() {
    const stroops = xlmToStroops(amountXlm);
    if (stroops === null) {
      setFormError("Enter an amount in XLM above 0, with up to 7 decimals.");
      return;
    }
    setFormError(null);
    void run(
      "guarded_send",
      buildGuardedSendOp({
        sender: address,
        recipient: recipient.trim(),
        stroops,
        allowLookalike: isLookalike && overrideAck,
      }),
      isLookalike && overrideAck
    );
  }

  function handleRegister() {
    const payee = payeeAddress.trim();
    const label = payeeLabel.trim();
    if (!isValidStellarAccount(payee)) {
      setFormError("Enter a valid 56-character Stellar address starting with G.");
      return;
    }
    if (label.length < 1 || label.length > 40) {
      setFormError("Give the payee a label of 1 to 40 characters.");
      return;
    }
    setFormError(null);
    void run("register_trusted", buildRegisterTrustedOp({ owner: address, payee, label }));
  }

  return (
    <section
      aria-labelledby="signed-heading"
      className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-7"
    >
      <h2 id="signed-heading" className="text-2xl sm:text-3xl leading-tight">
        Sign with your Freighter wallet
      </h2>
      <p className="mt-1 text-sm text-[var(--text-muted)]">
        Connected account <span className="font-mono-addr text-[var(--ink)]">{shortAddr(address, 8, 6)}</span>.
        Transactions are built here, checked on Soroban Testnet first, then signed in Freighter.
      </p>

      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="font-sans text-lg font-semibold text-[var(--ink)]">Send the amount above</h3>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Uses the recipient and amount from the pre-send check. The contract refuses a look-alike before
            Freighter asks you to sign.
          </p>
          {isLookalike && !overrideAck && (
            <p className="mt-3 rounded-lg bg-[var(--danger-surface)] px-3.5 py-2.5 text-sm text-[var(--danger)]">
              This recipient is a look-alike. To send anyway, open “Need to override?” above and tick the
              confirmation box. The override is recorded on-chain as <span className="font-mono-addr">allow_lookalike = true</span>.
            </p>
          )}
          {isLookalike && overrideAck && (
            <p className="mt-3 rounded-lg bg-[var(--danger-surface)] px-3.5 py-2.5 text-sm text-[var(--danger)]">
              Override confirmed. Sending will pass the look-alike check on purpose.
            </p>
          )}
          <div className="mt-4">
            <Button type="button" variant={isLookalike ? "danger" : "primary"} onClick={handleSend} disabled={!canSend}>
              {isLookalike ? "Send anyway with override" : "Sign and send with guarded_send"}
            </Button>
          </div>
        </div>

        <div>
          <h3 className="font-sans text-lg font-semibold text-[var(--ink)]">Add a trusted payee on-chain</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_150px]">
            <div>
              <Label htmlFor="payee-address">Payee address</Label>
              <Input
                id="payee-address"
                value={payeeAddress}
                onChange={(e) => setPayeeAddress(e.target.value)}
                placeholder="G…"
                spellCheck={false}
                autoComplete="off"
                className="font-mono-addr"
              />
            </div>
            <div>
              <Label htmlFor="payee-label">Label</Label>
              <Input
                id="payee-label"
                value={payeeLabel}
                onChange={(e) => setPayeeLabel(e.target.value)}
                placeholder="Ada Studio"
                maxLength={40}
              />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={handleRegister} disabled={busy}>
              Register trusted payee
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPayeeAddress(recipient.trim());
              }}
              disabled={busy}
            >
              Use recipient above
            </Button>
          </div>
        </div>
      </div>

      {formError && (
        <p role="alert" className="mt-4 text-sm font-medium text-[var(--danger)]">
          {formError}
        </p>
      )}

      {busy && (
        <p role="status" className="mt-4 rounded-lg bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text)]">
          {PHASE_TEXT[phase]}
        </p>
      )}

      {outcome && !busy && <OutcomeView outcome={outcome} onRetryFunded={onChanged} />}
    </section>
  );
}

function OutcomeView({ outcome }: { outcome: InvokeOutcome; onRetryFunded: () => void }) {
  const action = outcome.method === "register_trusted" ? "Registering the trusted payee" : "The guarded send";
  const box = (tone: "safe" | "danger" | "neutral", children: React.ReactNode) => (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={`mt-4 rounded-lg border p-4 text-sm ${
        tone === "safe"
          ? "border-[var(--safe-line)] bg-[var(--safe-surface)]"
          : tone === "danger"
            ? "border-[var(--danger-line)] bg-[var(--danger-surface)]"
            : "border-[var(--line)] bg-[var(--surface-subtle)]"
      }`}
    >
      {children}
    </div>
  );
  const txLink = (hash: string) => (
    <a
      href={explorerTxUrl(hash)}
      target="_blank"
      rel="noreferrer"
      className="font-mono-addr inline-flex min-h-[44px] items-center gap-1 text-[var(--accent)] underline underline-offset-2"
    >
      {shortAddr(hash, 10, 8)}
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
    </a>
  );

  switch (outcome.kind) {
    case "success":
      return box(
        "safe",
        <>
          <p className="font-semibold text-[var(--safe)]">
            {outcome.method === "register_trusted" ? "Trusted payee registered on-chain" : "Payment sent on Stellar Testnet"}
            {outcome.overrideUsed ? " (look-alike override used)" : ""}
          </p>
          <p className="mt-1 text-[var(--text)]">Transaction: {txLink(outcome.txHash)}</p>
        </>
      );
    case "lookalike-refused":
      return box(
        "danger",
        <>
          <p className="font-semibold text-[var(--danger)]">Refused on-chain: look-alike address (Error #5, LookalikeBlocked)</p>
          <p className="mt-1 text-[var(--text)]">
            Nothing was signed and no funds moved. Switch to the real payee, or open “Need to override?” above and
            confirm if you really mean to pay this address.
          </p>
          <p className="font-mono-addr mt-1.5 break-all text-xs text-[var(--danger)]">{outcome.detail}</p>
        </>
      );
    case "user-rejected":
      return box(
        "neutral",
        <>
          <p className="font-semibold text-[var(--ink)]">You declined the signature in Freighter</p>
          <p className="mt-1 text-[var(--text)]">{action} was cancelled. Nothing was submitted.</p>
        </>
      );
    case "wrong-network":
      return box(
        "danger",
        <>
          <p className="font-semibold text-[var(--danger)]">Freighter is not on Testnet</p>
          <p className="mt-1 text-[var(--text)]">
            Open Freighter, switch the network to Test Net, then try again. Nothing was signed.
          </p>
        </>
      );
    case "unfunded":
      return box(
        "danger",
        <>
          <p className="font-semibold text-[var(--danger)]">This account is not funded on Testnet yet</p>
          <p className="mt-1 text-[var(--text)]">
            <a
              href={outcome.friendbotUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[var(--accent)] underline underline-offset-2"
            >
              Fund it with Friendbot
            </a>
            , wait a few seconds, then try again.
          </p>
        </>
      );
    case "insufficient-balance":
      return box(
        "danger",
        <>
          <p className="font-semibold text-[var(--danger)]">Not enough XLM for this payment</p>
          <p className="mt-1 text-[var(--text)]">Lower the amount or fund the account, then try again. Nothing was submitted.</p>
        </>
      );
    case "contract-error":
      return box(
        "danger",
        <>
          <p className="font-semibold text-[var(--danger)]">
            Contract refused: {outcome.name}
            {outcome.code !== null ? ` (Error #${outcome.code})` : ""}
          </p>
          <p className="mt-1 text-[var(--text)]">{action} did not go through. Nothing was submitted.</p>
        </>
      );
    default:
      return box(
        "danger",
        <>
          <p className="font-semibold text-[var(--danger)]">{action} failed</p>
          <p className="mt-1 break-all text-[var(--text)]">{outcome.detail}</p>
          {outcome.txHash && <p className="mt-1">Transaction: {txLink(outcome.txHash)}</p>}
        </>
      );
  }
}
