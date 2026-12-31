# OrbitGuard

**Give AI agents task-scoped spending leases on Stellar with quote-binding, a price-spike circuit breaker, and a live attack lab.**

Today, letting an AI agent pay APIs over HTTP `x402` means choosing between constant manual approvals or handing over a wallet that a bug, prompt injection, or shady endpoint can drain. OrbitGuard turns that into a rule-locked session: mint a time-boxed Intent Lease (total budget, per-call cap, spike tolerance, and approved merchants), let the agent request real HTTP `402` quotes (verified against on-chain nonces and price rules), settle valid calls with receipts, and test every attack directly in the built-in Attack Lab. Judges click 4 attack buttons and watch the Soroban policy reject drains, rogue merchants, price spikes, and replays live — no manual CLI setup needed.

- **Live app:** Pending deployment (`http://localhost:3000` locally)
- **Testnet contract:** [`CDTZX5WC2JALTNJBWZUAEJT5SWRPU5ANO7WKDJ2YU4BMNP5B52EGQV2E`](https://stellar.expert/explorer/testnet/contract/CDTZX5WC2JALTNJBWZUAEJT5SWRPU5ANO7WKDJ2YU4BMNP5B52EGQV2E)
- **Track:** Agent Payments & Smart Accounts · Stellar Hacks: Full Orbit
- Built on [Stellar / Soroban](https://stellar.org/soroban) · HTTP `x402` Payment Required protocol

| Attack Lab | Lease Builder | Audit Feed |
|---|---|---|
| ![OrbitGuard Attack Lab](docs/attack-lab.png) | ![OrbitGuard Lease Builder](docs/lease-builder.png) | ![OrbitGuard Audit Feed](docs/audit-feed.png) |

## How it works

1. **Mint a task-scoped Intent Lease.** In the Lease Builder, the owner sets a job name, asset (`USDC` or `EURC`), total budget, per-call cap, reference price, price-spike tolerance, expiration TTL, and approved merchant addresses.
2. **Receive a real HTTP `402` quote.** When the agent calls `/api/x402/resource`, the server responds with HTTP `402 Payment Required` and a structured quote containing `merchant`, `assetCode`, `amountStroops`, `resourceHash`, `nonce`, and `expiresAt`.
3. **Enforce policy & circuit breakers.** OrbitGuard checks global freeze, lease status, TTL, quote expiry, replay nonce, merchant allowlist, total budget, velocity burst limit, and the price-spike circuit breaker — if an approved API suddenly jumps above the lease's reference tolerance, the lease auto-pauses and emits a `paused` event instead of reverting its pause state.
4. **Verify every defense in the Attack Lab.** Next to the normal `x402` flow, judges can trigger over-budget drains, rogue merchants, a 4.5× price-spike trap, and replayed invoices, watching the 3D Orbital Guard Ring shift state and logging every proof in the Audit Feed.

## How the x402 API is used

The built-in `x402` resource and policy gate drive the entire agent payment flow, not just a static balance display:

| What | Endpoint |
|---|---|
| Fetch live vault, lease, and audit snapshot | `GET /api/state` |
| Mint a task-scoped lease or pause/resume/freeze one | `POST /api/leases` · `PATCH /api/leases` |
| Toggle the global emergency kill switch | `POST /api/freeze` |
| Request a real HTTP `402 Payment Required` quote | `GET /api/x402/resource?scenario=normal&asset=USDC` |
| **Price-spike & replay safeguard**: verify quote and auto-pause on spikes | `POST /api/pay` (`nonce`, `resourceHash`, `amountStroops`) |

Server secrets stay inside `server-only` modules (`src/lib/server/store.ts`, `src/lib/server/security.ts`) with `zod` schema validation, same-origin CSRF checks on every mutating route, sliding-window IP rate limiting, and sanitized error responses.

## How Stellar / Soroban is used

- **Persistent auto-pause via `PaymentOutcome`.** In Soroban, returning `Err(...)` rolls back storage writes; `OrbitGuardContract::execute_payment` returns `Ok(PaymentOutcome::PausedPriceSpike)` / `Ok(PaymentOutcome::PausedVelocity)` so circuit-breaker pauses actually persist on-chain while emitting events.
- **Task-scoped Intent Leases (`create_lease`):** stores budget, unit cap, reference price, `max_spike_bps`, `expires_at`, burst window counters, and `allowed_merchants` per agent task.
- **Quote-bound `x402` settlement (`execute_payment`):** validates `X402Quote`, checks `UsedNonce(nonce)` to block replays, transfers directly from the vault contract using `token::Client`, and records the settled `resource_hash`.
- **Emergency controls (`resume_lease`, `freeze_lease`, `set_global_freeze`):** owner-authenticated controls to review paused leases, permanently freeze a single compromised agent, or halt every lease at once.
- **Sandbox & testnet parity:** `src/lib/policy-engine.ts` mirrors every contract check in exact order for instant local demos when `STELLAR_CONTRACT_ID` is not set.

## Run it locally

Requires Node.js `>=20` and npm (Rust + `cargo` for Soroban contract tests).

```bash
git clone <your-repo-url>
cd hackathon
npm install
cp .env.example .env # optional: set STELLAR_CONTRACT_ID for testnet mode
npm run build
npm start # http://localhost:3000
```

`npm test` runs the deterministic policy engine test suite with Vitest. For the Soroban smart contract:

```bash
cargo test --manifest-path contracts/orbit_guard/Cargo.toml
```

### Environment

See [`.env.example`](.env.example):

- `STELLAR_SIGNER_SECRET`: server-side Stellar signing key for testnet submission. Never commit it.
- `STELLAR_NETWORK`: target network (`testnet`).
- `STELLAR_RPC_URL`: Soroban RPC endpoint (default `https://soroban-testnet.stellar.org`).
- `STELLAR_CONTRACT_ID`: deployed `OrbitGuardContract` address (optional; empty runs deterministic sandbox mode).
- `ALLOWED_ORIGINS`: comma-separated allowed browser origins for mutating API routes.
- `ORBITGUARD_SANDBOX_MODE`: forces deterministic sandbox mode when not `false` (default `true`).

### Deploy

Deploy as a standard Next.js 16 Node app (e.g. Vercel or Railway): run `npm run build` and `npm start`, and configure `ALLOWED_ORIGINS` plus any Stellar testnet variables in the host dashboard.

## Project layout

```
contracts/orbit_guard/   Soroban smart contract (Rust) and unit tests
src/app/api/             Next.js 16 Route Handlers (x402, leases, pay, freeze, state)
src/components/          OrbitGuardApp dashboard and lazy-loaded Three.js 3D guard ring
src/lib/                 Shared types, zod schemas, and deterministic policy engine
src/lib/server/          server-only state store, Origin/CSRF guard, and rate limiter
tests/                   Vitest unit tests mirroring contract invariants
```

## Notes

OrbitGuard is a hackathon build for Stellar Hacks: Full Orbit. By default it runs in deterministic policy-sandbox mode so anyone can test every lease rule and attack vector immediately without funding a wallet; setting `STELLAR_CONTRACT_ID` and `ORBITGUARD_SANDBOX_MODE=false` targets Stellar testnet. Screenshot assets under `docs/` are pending final capture from the deployed build.
