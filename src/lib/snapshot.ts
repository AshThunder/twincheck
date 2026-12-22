import proof from "../../evidence/testnet-proof.json";
import type { PaymentRecord, TrustedPayee } from "./detector";

export const TESTNET_PROOF = proof;

export const CONTRACT_ID =
  (import.meta.env?.VITE_TWINCHECK_CONTRACT_ID as string | undefined) || proof.contractId;

export const HORIZON_URL =
  (import.meta.env?.VITE_STELLAR_HORIZON_URL as string | undefined) ||
  "https://horizon-testnet.stellar.org";

export const RPC_URL =
  (import.meta.env?.VITE_STELLAR_RPC_URL as string | undefined) ||
  "https://soroban-testnet.stellar.org";

export const DEMO_VICTIM_ADDRESS =
  (import.meta.env?.VITE_DEMO_VICTIM_ADDRESS as string | undefined) || proof.accounts.victim;

export const DEMO_POISONED_ADDRESS = proof.accounts.poisonedLookalike.address;
export const DEMO_REAL_ADA_ADDRESS = proof.accounts.trustedPayees[0].address;

export const SNAPSHOT_TRUSTED_PAYEES: readonly TrustedPayee[] =
  proof.accounts.trustedPayees.map((tp) => ({
    address: tp.address,
    label: tp.label,
    source: "on-chain",
  }));

export const SNAPSHOT_PAYMENTS: readonly PaymentRecord[] = proof.horizonPaymentsSnapshot;

export function explorerTxUrl(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function explorerContractUrl(id: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${id}`;
}

export function explorerAccountUrl(addr: string): string {
  return `https://stellar.expert/explorer/testnet/account/${addr}`;
}
