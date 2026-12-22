# RULES.md — Stellar Hacks: Full Orbit (TwinCheck)

Verified from DoraHacks detail, rules, ideas and resources tabs (captured in `/workspace/stellar-hacks/phase1_research.md`).

## Event & Deadline
- **Hackathon:** Stellar Hacks: Full Orbit — The 2026 Year in Review Hackathon (DoraHacks, SDF)
- **Track:** Default Track (single open track; no partner bounties)
- **Deadline:** **Tue 29 Dec 2026, 9:00 PM WAT** (20:00 UTC) — late submissions not accepted
- **Prizes:** $10,000 in XLM across top 10 (1st $3,000, 2nd $2,000, 3rd $1,250, 4th $1,000, 5th $750, 6th–10th $400)
- **Eligibility:** Solo builder, 18+, Nigeria eligible (Didit KYC within 14 days if winning)

## Judging Rubric (100 points)
Judges clone, build, and run submissions and verify on-chain references. Claims judges cannot confirm count as not done. Ties go to the higher Working Product score.

| Criterion | Weight | What TwinCheck must prove |
| --- | --- | --- |
| Working product | 30 | One-command run (`npm install && npm run demo`), live Horizon history scan + Soroban contract refusal on Stellar Testnet, zero login wall |
| Innovation | 25 | On-chain Soroban StrKey prefix/suffix look-alike guard + Horizon dust-poisoning detector (0 existing entries in 758-build census) |
| Market fit | 25 | Real address-poisoning threat for repeat Stellar payers, honest scope (Ethereum loss stats cited accurately, never claimed as Stellar numbers) |
| Code quality | 20 | Clean Rust Soroban contract + strict TypeScript + Vitest & Cargo unit tests + honest limitations + zero secrets committed |

## Required Deliverables
1. Public open-source repo (MIT LICENSE) with full source and clear README.
2. Working deployment on Stellar Testnet with verifiable contract ID and transaction hashes.
3. Clear one-command run instructions (`npm install && npm run demo`), `.env.example`, no committed secrets.
4. Demo video is optional (not created unless Chris asks).

## Hard Process Rules
- Do NOT create a GitHub repo, push, deploy to Vercel, or submit to DoraHacks without Chris's explicit yes.
- Never invent metrics or claim Ethereum loss figures as Stellar figures.
- State clearly what is live on Stellar Testnet vs cached/demo fallback.
