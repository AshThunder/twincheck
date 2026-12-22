# TwinCheck: Stop Stellar address poisoning before you sign

![TwinCheck hero and live Stellar Testnet refusal proof](docs/01-hero-desktop.png)

**Live demo:** https://twincheck.vercel.app · **Built for:** Stellar Hacks: Full Orbit (Default Track) · **Network:** Stellar Testnet · **License:** MIT

## Verify in 2 minutes (for judges — no sign-up, no wallet, no API keys)

Requires Node.js 22+. One command verifies the live Stellar Testnet contract and starts the web app:

```bash
npm install && npm run demo
```

1. `npm run demo` runs `scripts/verify-testnet.ts` against live Horizon Testnet and Soroban RPC:
   - Fetches real Horizon payment history for the seeded victim account and flags the `0.0001 XLM` dust-poisoning transaction.
   - Calls `check_recipient` on the deployed Soroban contract -> confirms the vanity look-alike impersonates `Ada Studio` (`GBD…WEN`).
   - Simulates `guarded_send` to the poisoned look-alike -> confirms **on-chain refusal (`HostError: Error(Contract, #5)` — `LookalikeBlocked`)**, zero stroops moved.
2. Open `http://localhost:5174`:
   - No login wall. The seeded victim account loads immediately (0 ms cached snapshot upgraded automatically by live Horizon + Soroban RPC; click **Run it live** anytime).
   - The poisoned look-alike `GBDS…YWEN` is pre-filled. Click **Test on-chain refusal (guarded_send)** to see the live Soroban RPC `Error(Contract, #5)` response.
   - Click **Switch to real Ada Studio** and **Simulate guarded_send on Soroban Testnet** to see the clean transfer allowed.
   - Scroll to **Horizon payment history and dust scan** to inspect the flagged `0.0001 XLM` dust-poisoning transaction with its Stellar Expert link.

## Proof it works (Stellar Testnet receipts)

All receipts are saved in [`evidence/testnet-proof.json`](evidence/testnet-proof.json) and verifiable on Stellar Expert:

| Artifact | Value / Link |
| --- | --- |
| **Soroban Contract (`twincheck-guard`)** | [`CDIZ4PUKPCV2V2DFRTZYFW66KLA63DEC7FOCNPAHVBCHV3VQSA4Z6PZF`](https://stellar.expert/explorer/testnet/contract/CDIZ4PUKPCV2V2DFRTZYFW66KLA63DEC7FOCNPAHVBCHV3VQSA4Z6PZF) |
| **WASM Upload TX** | [`c9b6b320…38c247`](https://stellar.expert/explorer/testnet/tx/c9b6b320c33e0c4a1b72992560031590e2f96aaed7b1d7cd5ce277c73338c247) |
| **Contract Deploy TX** | [`254012a6…231c9e`](https://stellar.expert/explorer/testnet/tx/254012a6b8f80aec0a4132af9baa620290020497d16ac31bf7c9c8b4ae231c9e) |
| **Seeded Victim Account** | [`GDY7RYUV…SI3Y3X`](https://stellar.expert/explorer/testnet/account/GDY7RYUVLZPXRL5V4U5OHAIBBBHEU7W3LRX2A5VKIYRUVSIHJTSI3Y3X) |
| **Real Ada Studio (trusted)** | `GBDP6RPH4YF2TVE7SE3IAZGDHAM435J6YOZ2XS4PMTQBT3QWNN4K2WEN` (`GBD…WEN`) |
| **Poisoned Vanity Look-Alike** | `GBDS2CVJTBFU4VN642ORJSAE6UOSPHHHDAX7LPJHLDRAZIEICYLDYWEN` (`GBD…WEN`, ground in 1,609,969 keys) |
| **Dust-Poisoning Attack TX (0.0001 XLM)** | [`cc8f5ba4…6bbe9e`](https://stellar.expert/explorer/testnet/tx/cc8f5ba49d5129a8b167df18447ecf6494d5580a8b50b3e686f50acff76bbe9e) |
| **On-Chain `guarded_send` Attack Result** | **REFUSED** (`HostError: Error(Contract, #5)` — `LookalikeBlocked`, 0 XLM moved) |
| **On-Chain Blocked Attempt Receipt TX** | [`b7daff4a…f90f5b`](https://stellar.expert/explorer/testnet/tx/b7daff4ad15323f507b774886c8b6a78c1d1b967f550cb1d8afec4901bf90f5b) |
| **Clean `guarded_send` to Ada Studio (25 XLM)** | [`c99bc03d…43e2f7`](https://stellar.expert/explorer/testnet/tx/c99bc03da4dcea6e6633bc27d26491f5f66a4f2d1fb8a189c1a3e033fb43e2f7) |

- **Automated tests:** **37 passing** (10 Soroban Rust contract tests via `npm run test:contract` + 27 TypeScript Vitest tests via `npm test`).

## The problem

Wallets truncate 56-character public keys to their first and last few characters (e.g. `GBD…WEN`). In an **address-poisoning attack**, an attacker watches a victim's outgoing payments, generates a vanity keypair matching a frequent payee's prefix and suffix, and sends a tiny dust payment so the poisoned address appears at the top of the victim's transaction history. When the victim later copies the address from history, funds go to the attacker.

Address poisoning is a documented real-world threat: USENIX Security 2025 analyzed large-scale blockchain address poisoning ([Tsuchiya et al., USENIX Security 2025](https://www.usenix.org/conference/usenixsecurity25/presentation/tsuchiya)), and The Block reported a single $50M address-poisoning loss in December 2025 ([The Block, 20 Dec 2025](https://www.theblock.co/news/ecosystems/2025-12-20-crypto-trader-loses-50-million-in-address-poisoning-attack-offers-1-million-bounty-for-return-383423)). *(Note: those cited studies and loss figures are from Ethereum, not Stellar; TwinCheck does not claim Stellar-specific loss numbers.)*

## What TwinCheck does

1. **Horizon history & dust-poisoning scanner (`src/lib/detector.ts`, `src/lib/horizon.ts`):** Reads the account's Horizon payment history, extracts known payees, and flags incoming dust payments (`<= 0.01 XLM`) sent by look-alike addresses that mimic a known payee's leading and trailing characters.
2. **On-chain Soroban look-alike guard (`contracts/twincheck-guard/src/lib.rs`):** Stores the sender's trusted payees on-chain and inspects the 56-byte ASCII StrKey of every `guarded_send` recipient inside the contract. If a recipient is a different address sharing `>= 3` leading and `>= 3` trailing characters with a trusted payee, the contract returns `Err(GuardError::LookalikeBlocked)` before calling `token.transfer`, unless the user explicitly passes `allow_lookalike = true`.
3. **Character-aligned pre-send diff & 3-mode fallback (`src/components/AddressDiff.tsx`, `src/lib/horizon.ts`):** Highlights the matching edges vs mismatched middle characters side by side, and falls back gracefully from `live` -> `hybrid` -> `snapshot` (`evidence/testnet-proof.json`) if testnet RPC/Horizon is slow or offline.

## How Stellar tech is used

| Stellar Primitive | Where in code | Proof in demo |
| --- | --- | --- |
| **Soroban Smart Contract (SDK v30, Protocol 30)** | `contracts/twincheck-guard/src/lib.rs` | Live `check_recipient` and `guarded_send` refusal (`Error #5`) on `CDIZ4PUK…Z6PZF` |
| **Horizon Payments API** | `src/lib/horizon.ts` | Live payment history fetch and dust-poisoning detection on `GDY7RYUV…SI3Y3X` |
| **Native XLM SAC + `token::Client`** | `contracts/twincheck-guard/src/lib.rs`, `scripts/seed-testnet.ts` | Clean 25 XLM transfer to Ada Studio (`c99bc03d…43e2f7`) |
| **FeeBumpTransaction (i64 fee)** | `scripts/deploy.ts` | Handles Stellar Testnet dynamic write-fee spikes during WASM deployment |
| **Freighter Wallet API** | `src/lib/wallet.ts` | Optional real testnet wallet connect alongside zero-login judge mode |

## Freighter signing (added after the first build)

When Freighter is connected, a **Sign with your Freighter wallet** panel appears. It can register a trusted payee on-chain (`register_trusted`) and send XLM through `guarded_send`, signed in Freighter. The path is: build the transaction, simulate and prepare it through Soroban RPC, sign with `signTransaction`, submit, then poll for the result (`src/lib/tx.ts`). Simulation runs before the wallet prompt, so a look-alike is refused (Error #5) without asking for a signature. Sending to a look-alike anyway needs the explicit override checkbox in “Need to override?”.

The panel shows these states: look-alike refused, success with a Stellar Expert testnet link, signature declined in Freighter, wallet not on Testnet (asks to switch), account not funded (Friendbot link), not enough XLM, and other contract errors by name.

```bash
npm run signed:testnet   # runs the same path on testnet with a local keypair signer
```

### What was verified, and how

- **Verified on Stellar Testnet with a local keypair signer** (`scripts/signed-send-testnet.ts`, same `invokeSigned` code the browser uses). Results are in [`evidence/signed-send-proof.json`](evidence/signed-send-proof.json):
  - `register_trusted` succeeded: [`f52473ab…84fe897`](https://stellar.expert/explorer/testnet/tx/f52473abfbe1a3393443be16cf0c292df48e5411e9182b2569a0c1e6484fe897)
  - `guarded_send` of 5 XLM to the real trusted payee succeeded: [`306d3fea…0ee2062`](https://stellar.expert/explorer/testnet/tx/306d3feaa8eded67a7c72ce45a6fbf0663255313c062b3cd395a2fe3f0ee2062). The payee balance went from 10210 to 10215 XLM.
  - `guarded_send` to the poisoned look-alike was refused with `Error(Contract, #5)` during simulation. Nothing was signed or submitted, so there is no transaction hash.
  - An unfunded sender was reported as unfunded, a send above the balance returned `Error(Contract, #10)` (insufficient balance), and a duplicate registration returned `AlreadyTrusted`.
- **Manually tested with the Freighter extension on Testnet** by the author. The same build, sign and submit path is also proven headlessly with a local keypair signer (`evidence/signed-send-proof.json`), and the Freighter adapter and its error mapping (declined signature, wrong network) are covered by unit tests with a mocked Freighter API (`tests/tx.test.ts`).
- The no-login judge path and the snapshot fallback are unchanged. The signing panel only appears after a successful Freighter connection.

## Screenshots

![On-chain attack refusal on poisoned look-alike](docs/02-attack-refused-desktop.png)
![Horizon payment history flagging 0.0001 XLM dust poisoning](docs/04-history-dust-desktop.png)

## Architecture

```
User / Judge (no login)
  ├── Horizon Testnet (/accounts/{id}/payments) ──▶ Dust-poisoning & known-payee scan
  │       └── fallback on timeout/error ──▶ evidence/testnet-proof.json snapshot
  └── Soroban Testnet RPC (twincheck-guard)
          ├── get_trusted(owner) / check_recipient(owner, recipient)
          ├── guarded_send(...) ──▶ LookalikeBlocked (#5) OR atomic SAC token.transfer
          └── record_blocked_attempt(...) ──▶ on-chain audit log + event
```

## Honest notes: what is live vs cached, and limitations

- **Live on Stellar Testnet:** The Soroban contract `CDIZ4PUK…Z6PZF`, the seeded victim/payee/poisoner accounts, the `0.0001 XLM` dust tx, the on-chain blocked-attempt receipt, the clean 25 XLM `guarded_send`, and the browser's **Run it live** / **Test on-chain refusal** buttons all run against live Stellar Testnet endpoints.
- **Cached fallback:** On first paint (0 ms), the UI renders the verified snapshot from `evidence/testnet-proof.json` and immediately upgrades to live Horizon + Soroban data in the background. If Horizon or RPC is unreachable, it stays on the snapshot and says so plainly.
- **What is not live / limitations:**
  - Runs on **Stellar Testnet only** (no mainnet deployment).
  - History-based and allowlist-based look-alike checks protect **repeat payees** and **registered trusted addresses**; they cannot detect a wrong address on a first-ever payment to someone you have never paid or registered.
  - Default on-chain threshold is `3` leading chars (`G` + 2) and `3` trailing chars (random collision rate ~1 in 4.2M), configurable via `set_thresholds`. An explicit override path (`allow_lookalike = true`) exists for rare legitimate collisions.
  - In the no-login judge mode, on-chain checks run via read-only Soroban `simulateTransaction` (no secret key is stored in the browser or repo). Freighter is wired for real wallet connection.

## Other commands

```bash
npm run dev            # Start Vite dev server only
npm run verify:testnet # Run live Horizon + Soroban testnet verification script
npm test               # Run 27 TypeScript Vitest unit tests
npm run test:contract  # Run 10 Soroban Rust unit tests
npm run typecheck      # Strict TypeScript check
npm run build          # Production Vite build
npm run build:contract # Compile Soroban WASM (wasm32v1-none)
npm run deploy:testnet # Deploy a fresh contract instance to Stellar Testnet
npm run seed:testnet   # Seed a fresh victim + vanity look-alike attack on Testnet
```

## Credits

- UI primitives from [Radix UI](https://www.radix-ui.com) (MIT) / restyled shadcn/ui pattern.
- Typefaces: [Newsreader](https://fontsource.org/fonts/newsreader), [IBM Plex Sans](https://fontsource.org/fonts/ibm-plex-sans), and [IBM Plex Mono](https://fontsource.org/fonts/ibm-plex-mono) via Fontsource (SIL Open Font License 1.1).
- Icons: [Lucide](https://lucide.dev) (ISC License).
