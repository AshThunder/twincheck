import { describe, expect, it } from "vitest";
import {
  analyzeHistory,
  checkRecipient,
  compareAddresses,
  isValidStellarAccount,
  shortAddr,
  type PaymentRecord,
  type TrustedPayee,
} from "../src/lib/detector";
import proof from "../evidence/testnet-proof.json";

const VICTIM = proof.accounts.victim;
const ADA = proof.accounts.trustedPayees[0].address;
const KEMI = proof.accounts.trustedPayees[1].address;
const TUNDE = proof.accounts.trustedPayees[2].address;
const POISONED = proof.accounts.poisonedLookalike.address;

const TRUSTED: TrustedPayee[] = proof.accounts.trustedPayees.map((t) => ({
  address: t.address,
  label: t.label,
  source: "on-chain",
}));

const PAYMENTS: PaymentRecord[] = proof.horizonPaymentsSnapshot;

describe("isValidStellarAccount", () => {
  it("accepts real G... Ed25519 StrKeys", () => {
    expect(isValidStellarAccount(VICTIM)).toBe(true);
    expect(isValidStellarAccount(ADA)).toBe(true);
    expect(isValidStellarAccount(POISONED)).toBe(true);
  });

  it("rejects malformed strings, contract IDs, and bad checksums", () => {
    expect(isValidStellarAccount("")).toBe(false);
    expect(isValidStellarAccount("GABC")).toBe(false);
    expect(isValidStellarAccount(proof.contractId)).toBe(false);
    expect(isValidStellarAccount(ADA.slice(0, -1) + "A")).toBe(false);
  });
});

describe("compareAddresses", () => {
  it("detects real vanity look-alike against Ada Studio", () => {
    const cmp = compareAddresses(POISONED, ADA);
    expect(cmp.sameAddress).toBe(false);
    expect(cmp.prefixMatch).toBeGreaterThanOrEqual(3);
    expect(cmp.suffixMatch).toBeGreaterThanOrEqual(3);
    expect(cmp.isLookalike).toBe(true);
    expect(cmp.candidateSegments.prefix).toBe(cmp.targetSegments.prefix);
    expect(cmp.candidateSegments.suffix).toBe(cmp.targetSegments.suffix);
    expect(cmp.candidateSegments.middle).not.toBe(cmp.targetSegments.middle);
  });

  it("never flags identical addresses as look-alikes", () => {
    const cmp = compareAddresses(ADA, ADA);
    expect(cmp.sameAddress).toBe(true);
    expect(cmp.isLookalike).toBe(false);
  });

  it("does not flag unrelated accounts", () => {
    const cmp = compareAddresses(KEMI, TUNDE);
    expect(cmp.isLookalike).toBe(false);
  });
});

describe("analyzeHistory & dust-poisoning detection", () => {
  it("identifies outgoing payees and flags incoming dust from poisoned look-alike", () => {
    const analysis = analyzeHistory(VICTIM, PAYMENTS, TRUSTED);
    expect(analysis.knownPayees.length).toBeGreaterThanOrEqual(3);
    expect(analysis.totalOutgoingPayments).toBeGreaterThanOrEqual(4);
    expect(analysis.dustFlags.length).toBe(1);
    expect(analysis.dustFlags[0].payment.from).toBe(POISONED);
    expect(analysis.dustFlags[0].impersonatedPayee.address).toBe(ADA);
    expect(analysis.dustFlags[0].payment.txHash).toBe(
      proof.transactions.dustPoisoningAttack.txHash
    );
  });

  it("works from Horizon history alone even with no on-chain trusted list", () => {
    const analysis = analyzeHistory(VICTIM, PAYMENTS, []);
    expect(analysis.dustFlags.length).toBe(1);
    expect(analysis.dustFlags[0].impersonatedPayee.address).toBe(ADA);
    const verdict = checkRecipient(POISONED, analysis);
    expect(verdict.kind).toBe("lookalike-blocked");
  });

  it("ignores normal incoming payments above dust threshold", () => {
    const bigIncoming: PaymentRecord[] = [
      ...PAYMENTS.filter((p) => p.from !== POISONED),
      {
        id: "big-1",
        createdAt: "2026-12-22T18:00:00Z",
        txHash: "abc123",
        from: POISONED,
        to: VICTIM,
        amount: "50.0000000",
        assetCode: "XLM",
      },
    ];
    const analysis = analyzeHistory(VICTIM, bigIncoming, TRUSTED);
    expect(analysis.dustFlags.length).toBe(0);
    // Pre-send check STILL catches POISONED even without a dust flag!
    expect(checkRecipient(POISONED, analysis).kind).toBe("lookalike-blocked");
  });
});

describe("checkRecipient verdicts", () => {
  const analysis = analyzeHistory(VICTIM, PAYMENTS, TRUSTED);

  it("blocks the poisoned look-alike and attaches dust tx hash", () => {
    const v = checkRecipient(POISONED, analysis);
    expect(v.kind).toBe("lookalike-blocked");
    expect(v.matchedPayee?.address).toBe(ADA);
    expect(v.dustTxHash).toBe(proof.transactions.dustPoisoningAttack.txHash);
  });

  it("approves exact match on-chain trusted payees", () => {
    const v = checkRecipient(ADA, analysis);
    expect(v.kind).toBe("trusted");
    expect(v.matchedPayee?.label).toBe("Ada Studio");
  });

  it("flags self-send and invalid addresses cleanly", () => {
    expect(checkRecipient(VICTIM, analysis).kind).toBe("self");
    expect(checkRecipient("not-an-address", analysis).kind).toBe("invalid");
  });

  it("shortAddr formats long addresses cleanly", () => {
    expect(shortAddr(ADA, 4, 4)).toBe(`${ADA.slice(0, 4)}…${ADA.slice(-4)}`);
  });
});
