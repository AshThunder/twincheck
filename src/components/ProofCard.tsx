import { ExternalLink, ShieldAlert } from "lucide-react";
import { compareAddresses, shortAddr } from "../lib/detector";
import {
  CONTRACT_ID,
  DEMO_POISONED_ADDRESS,
  DEMO_REAL_ADA_ADDRESS,
  TESTNET_PROOF,
  explorerContractUrl,
  explorerTxUrl,
} from "../lib/snapshot";
import { AddressDiff } from "./AddressDiff";

export function ProofCard() {
  const cmp = compareAddresses(DEMO_POISONED_ADDRESS, DEMO_REAL_ADA_ADDRESS);

  return (
    <aside
      aria-label="Verified Stellar Testnet refusal proof"
      className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl leading-tight">
            Caught live on Stellar Testnet
          </h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Vanity look-alike generated in{" "}
            <span className="tabular-nums font-medium text-[var(--ink)]">
              {TESTNET_PROOF.accounts.poisonedLookalike.vanityAttempts.toLocaleString()}
            </span>{" "}
            keys; refused atomically by the Soroban contract.
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--danger)] px-2.5 py-1 text-xs font-semibold text-white">
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          REFUSED
        </span>
      </div>

      <div className="mt-4">
        <AddressDiff
          candidateLabel="Poisoned dust sender (blocked)"
          targetLabel="Real Ada Studio (trusted payee)"
          comparison={cmp}
          compact
        />
      </div>

      <dl className="mt-5 grid grid-cols-1 gap-2.5 border-t border-[var(--line)] pt-4 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-[var(--text-muted)]">Soroban guard verdict</dt>
          <dd className="font-mono-addr mt-0.5 font-medium text-[var(--danger)]">
            Error(Contract, #5) LookalikeBlocked
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Funds moved on attack</dt>
          <dd className="tabular-nums mt-0.5 font-medium text-[var(--ink)]">
            0.0000000 XLM (120 XLM saved)
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Deployed contract</dt>
          <dd className="mt-0.5">
            <a
              href={explorerContractUrl(CONTRACT_ID)}
              target="_blank"
              rel="noreferrer"
              className="font-mono-addr inline-flex items-center gap-1 text-[var(--accent)] underline underline-offset-2 hover:text-[var(--accent-hover)]"
            >
              {shortAddr(CONTRACT_ID, 6, 6)}
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">On-chain block receipt</dt>
          <dd className="mt-0.5">
            <a
              href={explorerTxUrl(TESTNET_PROOF.transactions.blockedAttemptReceipt.txHash)}
              target="_blank"
              rel="noreferrer"
              className="font-mono-addr inline-flex items-center gap-1 text-[var(--accent)] underline underline-offset-2 hover:text-[var(--accent-hover)]"
            >
              {shortAddr(TESTNET_PROOF.transactions.blockedAttemptReceipt.txHash, 6, 6)}
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </dd>
        </div>
      </dl>
    </aside>
  );
}
