import { StrKey } from "@stellar/stellar-sdk";

export interface PaymentRecord {
  readonly id: string;
  readonly createdAt: string;
  readonly txHash: string;
  readonly from: string;
  readonly to: string;
  readonly amount: string;
  readonly assetCode: string;
}

export interface TrustedPayee {
  readonly address: string;
  readonly label: string;
  readonly source: "on-chain" | "history";
  readonly txCount?: number;
  readonly totalSent?: number;
  readonly lastPaidAt?: string;
}

export interface AddressSegments {
  readonly prefix: string;
  readonly middle: string;
  readonly suffix: string;
}

export interface EdgeComparison {
  readonly sameAddress: boolean;
  readonly prefixMatch: number;
  readonly suffixMatch: number;
  readonly isLookalike: boolean;
  readonly candidateSegments: AddressSegments;
  readonly targetSegments: AddressSegments;
}

export interface DustPoisoningFlag {
  readonly payment: PaymentRecord;
  readonly impersonatedPayee: TrustedPayee;
  readonly prefixMatch: number;
  readonly suffixMatch: number;
  readonly reason: string;
}

export interface HistoryAnalysis {
  readonly account: string;
  readonly knownPayees: readonly TrustedPayee[];
  readonly dustFlags: readonly DustPoisoningFlag[];
  readonly totalOutgoingPayments: number;
  readonly totalIncomingPayments: number;
}

export type CheckVerdictKind =
  | "invalid"
  | "self"
  | "trusted"
  | "known-payee"
  | "lookalike-blocked"
  | "new-address";

export interface RecipientVerdict {
  readonly kind: CheckVerdictKind;
  readonly recipient: string;
  readonly headline: string;
  readonly detail: string;
  readonly matchedPayee?: TrustedPayee;
  readonly comparison?: EdgeComparison;
  readonly dustTxHash?: string;
}

export const DEFAULT_MIN_PREFIX = 3; // 'G' + 2 chars
export const DEFAULT_MIN_SUFFIX = 3; // last 3 chars
export const DUST_THRESHOLD_XLM = 0.01;

export function isValidStellarAccount(address: string): boolean {
  const trimmed = address.trim();
  if (trimmed.length !== 56 || !trimmed.startsWith("G")) {
    return false;
  }
  return StrKey.isValidEd25519PublicKey(trimmed);
}

export function compareAddresses(
  candidate: string,
  target: string,
  minPrefix = DEFAULT_MIN_PREFIX,
  minSuffix = DEFAULT_MIN_SUFFIX
): EdgeComparison {
  const a = candidate.trim();
  const b = target.trim();
  const sameAddress = a === b;
  const n = Math.min(a.length, b.length);

  let prefixMatch = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) prefixMatch++;
    else break;
  }

  let suffixMatch = 0;
  for (let i = 0; i < n; i++) {
    if (a[a.length - 1 - i] === b[b.length - 1 - i]) suffixMatch++;
    else break;
  }

  // Avoid overlapping prefix and suffix if strings are very similar
  const safeSuffix = Math.min(suffixMatch, Math.max(0, n - prefixMatch));
  const isLookalike = !sameAddress && prefixMatch >= minPrefix && suffixMatch >= minSuffix;

  const split = (s: string): AddressSegments => ({
    prefix: s.slice(0, prefixMatch),
    middle: s.slice(prefixMatch, s.length - safeSuffix),
    suffix: safeSuffix > 0 ? s.slice(s.length - safeSuffix) : "",
  });

  return {
    sameAddress,
    prefixMatch,
    suffixMatch,
    isLookalike,
    candidateSegments: split(a),
    targetSegments: split(b),
  };
}

export function analyzeHistory(
  account: string,
  payments: readonly PaymentRecord[],
  onChainTrusted: readonly TrustedPayee[] = [],
  minPrefix = DEFAULT_MIN_PREFIX,
  minSuffix = DEFAULT_MIN_SUFFIX
): HistoryAnalysis {
  const byAddress = new Map<string, TrustedPayee>();

  // 1. Seed with on-chain trusted payees first
  for (const tp of onChainTrusted) {
    byAddress.set(tp.address, { ...tp, source: "on-chain" });
  }

  let totalOutgoingPayments = 0;
  let totalIncomingPayments = 0;

  // 2. Fold outgoing payment history into known payees
  for (const p of payments) {
    if (p.from === account && p.to && p.to !== account) {
      totalOutgoingPayments++;
      const amt = Number.parseFloat(p.amount) || 0;
      const existing = byAddress.get(p.to);
      if (existing) {
        byAddress.set(p.to, {
          ...existing,
          txCount: (existing.txCount ?? 0) + 1,
          totalSent: Number(((existing.totalSent ?? 0) + amt).toFixed(7)),
          lastPaidAt:
            !existing.lastPaidAt || p.createdAt > existing.lastPaidAt
              ? p.createdAt
              : existing.lastPaidAt,
        });
      } else {
        byAddress.set(p.to, {
          address: p.to,
          label: `Past payee ${p.to.slice(0, 4)}…${p.to.slice(-4)}`,
          source: "history",
          txCount: 1,
          totalSent: Number(amt.toFixed(7)),
          lastPaidAt: p.createdAt,
        });
      }
    } else if (p.to === account && p.from && p.from !== account) {
      totalIncomingPayments++;
    }
  }

  const knownPayees = Array.from(byAddress.values()).sort(
    (a, b) => (b.totalSent ?? 0) - (a.totalSent ?? 0)
  );

  // 3. Scan incoming payments for address-poisoning dust attacks
  const dustFlags: DustPoisoningFlag[] = [];
  for (const p of payments) {
    if (p.to !== account || !p.from || p.from === account) continue;
    const amt = Number.parseFloat(p.amount) || 0;
    if (amt > DUST_THRESHOLD_XLM) continue;
    if (byAddress.has(p.from)) continue;

    let bestMatch: { payee: TrustedPayee; prefixMatch: number; suffixMatch: number } | null = null;
    for (const payee of knownPayees) {
      const cmp = compareAddresses(p.from, payee.address, minPrefix, minSuffix);
      if (cmp.isLookalike) {
        const score = cmp.prefixMatch + cmp.suffixMatch;
        const bestScore = bestMatch ? bestMatch.prefixMatch + bestMatch.suffixMatch : 0;
        if (score > bestScore) {
          bestMatch = {
            payee,
            prefixMatch: cmp.prefixMatch,
            suffixMatch: cmp.suffixMatch,
          };
        }
      }
    }

    if (bestMatch) {
      dustFlags.push({
        payment: p,
        impersonatedPayee: bestMatch.payee,
        prefixMatch: bestMatch.prefixMatch,
        suffixMatch: bestMatch.suffixMatch,
        reason: `Incoming ${p.amount} ${p.assetCode} dust from a look-alike matching ${bestMatch.payee.label}'s first ${bestMatch.prefixMatch} and last ${bestMatch.suffixMatch} characters.`,
      });
    }
  }

  return {
    account,
    knownPayees,
    dustFlags,
    totalOutgoingPayments,
    totalIncomingPayments,
  };
}

export function checkRecipient(
  recipientRaw: string,
  analysis: HistoryAnalysis,
  minPrefix = DEFAULT_MIN_PREFIX,
  minSuffix = DEFAULT_MIN_SUFFIX
): RecipientVerdict {
  const recipient = recipientRaw.trim();
  if (!isValidStellarAccount(recipient)) {
    return {
      kind: "invalid",
      recipient,
      headline: "Not a valid Stellar account address",
      detail: "Enter a 56-character Stellar public key starting with G.",
    };
  }

  if (recipient === analysis.account) {
    return {
      kind: "self",
      recipient,
      headline: "This is your own account",
      detail: "Sending to yourself does not require a recipient check.",
    };
  }

  const exact = analysis.knownPayees.find((p) => p.address === recipient);
  if (exact) {
    if (exact.source === "on-chain") {
      return {
        kind: "trusted",
        recipient,
        headline: `Trusted payee: ${exact.label}`,
        detail: `Exact match against your on-chain Soroban trusted list${
          exact.txCount ? ` (${exact.txCount} prior payment${exact.txCount === 1 ? "" : "s"})` : ""
        }.`,
        matchedPayee: exact,
      };
    }
    return {
      kind: "known-payee",
      recipient,
      headline: "Known recipient from Horizon history",
      detail: `You previously sent ${exact.totalSent ?? 0} XLM across ${exact.txCount ?? 1} payment(s) to this exact address.`,
      matchedPayee: exact,
    };
  }

  let best: { payee: TrustedPayee; cmp: EdgeComparison } | null = null;
  for (const payee of analysis.knownPayees) {
    const cmp = compareAddresses(recipient, payee.address, minPrefix, minSuffix);
    if (cmp.isLookalike) {
      const score = cmp.prefixMatch + cmp.suffixMatch;
      const bestScore = best ? best.cmp.prefixMatch + best.cmp.suffixMatch : 0;
      if (score > bestScore) {
        best = { payee, cmp };
      }
    }
  }

  if (best) {
    const dustFlag = analysis.dustFlags.find((d) => d.payment.from === recipient);
    return {
      kind: "lookalike-blocked",
      recipient,
      headline: `Look-alike address blocked — impersonates ${best.payee.label}`,
      detail: `Copies the first ${best.cmp.prefixMatch} characters (${best.cmp.candidateSegments.prefix}) and last ${best.cmp.suffixMatch} characters (${best.cmp.candidateSegments.suffix}) of ${best.payee.label}, but the middle characters differ. The Soroban contract will refuse this transfer.`,
      matchedPayee: best.payee,
      comparison: best.cmp,
      dustTxHash: dustFlag?.payment.txHash,
    };
  }

  return {
    kind: "new-address",
    recipient,
    headline: "New address — no look-alike match",
    detail:
      "You have not paid this address before, and it does not mimic the edges of any known payee. Verify out-of-band before sending a large amount.",
  };
}

export function shortAddr(addr: string, head = 6, tail = 6): string {
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}
