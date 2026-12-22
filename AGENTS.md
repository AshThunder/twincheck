# AGENTS.md — TwinCheck

## Overview
TwinCheck is an address-poisoning guard for Stellar Testnet. It combines a Horizon payment-history and dust-poisoning scanner with an on-chain Soroban smart contract (`twincheck-guard`) that compares recipient StrKey prefix/suffix bytes against the sender's trusted payees and refuses look-alikes atomically before any token transfer.

## Key paths
- `contracts/twincheck-guard/src/lib.rs` — Soroban smart contract (`soroban-sdk 30.1.0`)
- `contracts/twincheck-guard/src/test.rs` — 10 Rust unit tests
- `src/lib/detector.ts` — Pure TypeScript StrKey validation, prefix/suffix edge matching, and dust-poisoning scanner
- `src/lib/horizon.ts` — 3-mode demo fallback chain (`live | hybrid | snapshot`)
- `src/lib/stellar.ts` — Soroban RPC client for live `get_trusted` and `guarded_send` simulation
- `evidence/testnet-proof.json` — Recorded Stellar Testnet contract ID, addresses, and verified transaction hashes
- `scripts/deploy.ts` — Uploads WASM and deploys to Stellar Testnet (handles FeeBump when Testnet write-fee spikes)
- `scripts/seed-testnet.ts` — Seeds victim + payees, grinds a real vanity look-alike, sends dust, proves on-chain refusal, and saves `evidence/testnet-proof.json`
- `scripts/verify-testnet.ts` — Read-only live Stellar Testnet verification script run by `npm run demo`

## Verification commands
1. Contract tests: `npm run test:contract`
2. TypeScript tests, types & build: `npm run typecheck && npm test && npm run build`
3. Live testnet verification: `npm run verify:testnet`
4. One-command judge demo: `npm install && npm run demo`

## Deployed Stellar Testnet contract
- Contract ID: `CDIZ4PUKPCV2V2DFRTZYFW66KLA63DEC7FOCNPAHVBCHV3VQSA4Z6PZF`
- Horizon: `https://horizon-testnet.stellar.org`
- Soroban RPC: `https://soroban-testnet.stellar.org`
