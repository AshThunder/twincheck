# CUTLIST.md — TwinCheck MVP Scope

One core flow: **Load account (seeded testnet victim or Freighter) → inspect Horizon history (dust poisoning flagged) → check recipient before sending → look-alike REFUSED on-chain / real payee SENT on-chain.**

## Must (ships for Stellar Hacks: Full Orbit)
1. **Soroban contract (`twincheck-guard`)**: `register_trusted`, `remove_trusted`, `get_trusted`, `check_recipient`, `guarded_send` (refuses look-alikes on-chain with `LookalikeBlocked` unless explicitly overridden), `record_blocked_attempt`, `get_blocked_attempts`. Unit tested in Rust and deployed to Stellar Testnet.
2. **Horizon history & dust-poisoning scanner**: pure TypeScript StrKey detector (`src/lib/detector.ts`) + Horizon Testnet fetcher with 3-mode fallback chain (`live | hybrid | snapshot` with 2s timeout + `Run it live` button).
3. **Seeded real testnet attack script (`scripts/seed-testnet.ts`)**: creates victim + trusted payees, sends real past payments, grinds a real vanity look-alike Stellar keypair matching prefix+suffix, sends a real dust-poisoning tx, proves on-chain `guarded_send` refusal, records blocked attempt on-chain, and executes a clean `guarded_send` to the real payee. Saves all receipts to `evidence/testnet-proof.json`.
4. **Judge-proof web UI (restyled shadcn/ui, Unvibe + WCAG AA)**: no login wall, asymmetric split hero with live proof card on the right, 1-click "Paste poisoned look-alike" & "Paste real payee" buttons, character-aligned 56-char diff, live on-chain refusal test, Horizon ledger table with dust flags, and links to `evidence/` + Stellar Expert.
5. **Tests, docs & verification**: Rust contract tests + Vitest TS tests, MIT `LICENSE`, `AGENTS.md`, Judge Verification Dossier `README.md`, and responsive screenshots (desktop + mobile) in `docs/`.

## Should (only if Must is green)
- Freighter wallet connect for real single-signer testnet accounts alongside the no-login judge demo.
- Explicit override flow (requires typing the 4-char middle mismatch) for rare legitimate look-alikes.

## Won't (explicitly cut)
- Mainnet deployment or mainnet wallet signing.
- Browser extension / Freighter plugin fork (web pre-flight check + Soroban contract guard is the complete MVP).
- User accounts, backend database, or analytics dashboards.
- Video editing (optional per rules; only if Chris asks).
