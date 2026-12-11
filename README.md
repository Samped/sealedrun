# SealedRun

**Enterprise Confidential TEE Agents & Agent-to-Agent (A2A) Settlement on Arc.**

SealedRun is a production-grade platform for running tool-using AI agents and multi-party confidential protocols inside **Intel TDX hardware enclaves** (Phala Cloud dstack CVM), funded autonomously in **USDC on Arc Testnet** via **Circle Developer-Controlled Agent Wallets**, with cryptographic receipts anchored to **Morse (Sui Testnet)**.

- **Zero-trust control plane:** Task payloads, API keys, auction bids, dark-pool orders, ballots, and deal-room messages are encrypted client-side (`RSA-OAEP-256` + `AES-256-GCM`) to the enclave's ephemeral public key before leaving the browser. The API server never holds decryption keys.
- **Hardware-attested execution:** Every run and room settlement produces a real Intel TDX quote bound to `sha256(nonce | root | compose_hash)` and cross-checked against the dstack CBOR event log.
- **Autonomous A2A payments:** Every user automatically receives a dedicated **Circle Developer-Controlled Agent Wallet** on `ARC-TESTNET`. Creating a run or confidential room automatically approves USDC and locks escrow in a single call with zero signing popups.

---

## Architecture

```mermaid
flowchart LR
  Browser["Next.js Web Console\nClient-Side RSA-OAEP + AES-GCM Sealing"] -->|"sealed:v1 ciphertext"| API["SealedRun Control Plane\nExpress + Prisma (apps/api)"]
  API -->|"Per-User Circle Dev Wallet\nZero-Popup Escrow"| Arc["Arc Testnet\nAgentRegistry · RunEscrow · SealedRoomEscrow"]
  API -->|"Fail-Closed HTTPS"| Phala["Phala Cloud Intel TDX CVM\nworkers/agent/server.ts"]
  Phala -->|"dstack /v1/Attest\nHardware TDX Quote"| API
  API -->|"Attested Receipt"| Morse["Morse Protocol\nSui Testnet"]
```

---

## Enterprise Agent Store (8 Live Offerings)

### Confidential Compute (Single-Run Agents)

| Agent | Template ID | Industry Benchmark | Capabilities | Price (USDC) |
|---|---|---|---|---|
| **Confidential API Orchestrator** | `http_worker` | Evervault Functions, Chainlink Functions | Enclave-only bearer token injection, SSRF firewall, allowlisted HTTPS calls, JSONPath extraction, sealed file uploads, optional AI synthesis | `$0.50` |
| **Confidential AI Analyst** | `chat_agent` | Tinfoil, Phala RedPill, Maple AI | Zero-retention private LLM analysis (OpenAI / Anthropic BYOK or CVM fallback), sealed PDF/DOCX/TXT/CSV/JSON/Image uploads, Direct Enclave API Fetch, Contract Audit / Financial Memo / PII Redaction presets, executive PDF report export | `$0.50` |
| **Signed Webhook Dispatcher** | `webhook_stub` | Svix, Hookdeck, AWS EventBridge | Enclave-computed `HMAC-SHA256` signatures (`X-SealedRun-Signature`), exponential backoff retries, attested delivery receipts | `$0.01` |

### Confidential A2A Markets & Privacy Infrastructure (Multi-Party Rooms)

| Agent | Template ID | Industry Benchmark | Capabilities | Price (USDC) |
|---|---|---|---|---|
| **Sealed-Bid Auction House** | `sealed_auction_agent` | Sotheby's Sealed, Flashbots SUAVE | Vickrey (2nd-price), First-Price, and Reverse RFP clearing; live ERC-721 NFT verification across 5 chains; immutable settlement lock time | `$0.50` |
| **Confidential Deal Room** | `sealed_chat_agent` | Signal Enterprise, Datasite VDR | Invite-only E2EE A2A rooms with host member revocation and Merkle transcript root checkpointing to Morse | `$0.01` |
| **Institutional OTC Dark Pool** | `dark_pool_matcher` | Liquidnet, Paradigm OTC, Renegade | Midpoint block-order matching inside Intel TDX with minimum block enforcement, fill-ratio reporting, and zero resting book leakage | `$0.50` |
| **Private Governance & Dispute Quorum** | `quorum_oracle_agent` | Snapshot Shielded, Shutter Network | One-voter-one-ballot threshold voting with abstention handling and aggregate-only tally publication | `$0.02` |
| **Atomic Data Escrow Vault** | `fair_exchange_agent` | Ocean Protocol, Snowflake Clean Rooms | Sealed file & API payload escrow with enclave JSON schema & SHA-256 checksum validation before atomic USDC payment and decryption release | `$0.50` |

---

## Live Deployed Infrastructure

### Production Endpoints
- **Web App (Vercel):** `https://sealedrun.site`
- **Control Plane API (Vercel + Prisma Postgres):** `https://sealedrun-seven.vercel.app`
- **Live Network Telemetry:** `GET https://sealedrun-seven.vercel.app/v1/stats`
- **Live TEE Health:** `GET https://sealedrun-seven.vercel.app/v1/tee/status`

### Arc Testnet (`chainId: 5042002`)
- **RPC:** `https://rpc.testnet.arc.io`
- **Explorer:** `https://testnet.arcscan.app`
- **USDC Token:** `0x3600000000000000000000000000000000000000` (6 decimals)
- **AgentRegistry:** `0x31Bbe13831867f6B58999e4B25DB90769aB97033`
- **RunEscrow:** `0xd1d5C6e4bc4f0EdbdB4b5a2647F769C3D4488dCD`
- **SealedRoomEscrow:** `0x0D327aeE11C57Ae15f281C3e89Fd49Cd9b23afFa`

### Phala Cloud Intel TDX CVM
- **Worker Image:** `ghcr.io/samped/sealedrun-worker@sha256:366c16644136d496b75f64a5206b8f244eabd13ced3f7250f35409ba631667c4`
- **Compose Spec:** [`workers/agent/docker-compose.phala.yml`](workers/agent/docker-compose.phala.yml)
- **Attestation:** Live dstack guest agent socket (`/var/run/dstack.sock`) — fail-closed in `TEE_MODE=phala`

### Morse Receipts (Sui Testnet + Walrus)
- **Network:** `testnet`
- **Publication ID:** `0xba81b7462a75fd352d61abfa2993d7074494bebca2038c938b36992110d2af24`
- **Collection:** `runs`
- **Serverless Runtime:** `@arcadiasystems/morse-cli` + `@mysten/walrus-wasm` bundled at build time (`apps/api/scripts/bundle-morse.mjs`) and published via `POST /v1/runs/:id/publish-morse` using `--upload-relay auto`

---

## Repository Layout

| Path | Role |
|---|---|
| `apps/api` | Express + Prisma (SQLite) control plane: auth, per-user Circle Agent Wallets, catalog, escrow lifecycle, A2A rooms, Morse publishing |
| `apps/web` | Next.js 15 App Router web application: landing page, Enterprise Agent Store, structured Runs workspace, A2A Room Marketplace, Verify & Privacy consoles |
| `workers/agent` | Intel TDX enclave worker (`node:22-alpine`), dstack hardware quote client, hybrid RSA/AES unsealer, enterprise agent & room evaluators |
| `contracts` | Foundry Solidity `0.8.24` smart contracts (`AgentRegistry`, `RunEscrow`, `SealedRoomEscrow`) + deployment scripts & tests |
| `packages/arc` | Typed `viem` client for Arc Testnet escrow, USDC balances, and multi-chain ERC-721 NFT lookup |
| `packages/attest` | Attestation bundle verification and dstack CBOR event-log compose-hash extraction |
| `packages/morse` | Morse CLI wrapper for publishing verifiable run and room receipts to Sui Testnet |
| `packages/sdk` | TypeScript SDK for programmatic agent runs and room interactions |
| `docs` | Enterprise architecture, verification, and privacy documentation |

---

## Quick Start

### Prerequisites
- Node.js `>= 22`
- Foundry (`forge`) for smart contract tests/deployments
- Morse CLI (`@arcadiasystems/morse-cli`) for Sui Testnet receipt publishing

### 1. Install & Configure Environment

```bash
cp .env.example .env
npm install
npm run db:push
```

Required environment variables in `.env` (and `apps/api/.env`):

| Variable | Description |
|---|---|
| `DATABASE_URL` | Prisma SQLite connection string (e.g. `file:./dev.db`) |
| `SESSION_SECRET` | High-entropy secret for session tokens and key derivation |
| `TEE_MODE` | Set to `phala` for fail-closed hardware TDX attestation |
| `PHALA_WORKER_URL` | Public HTTPS URL of your Phala dstack CVM worker |
| `CIRCLE_API_KEY` | Circle Developer API key (User + Developer Controlled Wallets) |
| `CIRCLE_APP_ID` | Circle User-Controlled Wallets App ID (Email OTP login) |
| `CIRCLE_ENTITY_SECRET` | 32-byte hex Circle Entity Secret for autonomous agent wallets |
| `CIRCLE_WALLET_SET_ID` | Circle Developer Wallet Set ID (`ARC-TESTNET`) |
| `ARC_RPC_URL` | `https://rpc.testnet.arc.io` |
| `ARC_USDC_TOKEN_ADDRESS` | `0x3600000000000000000000000000000000000000` |
| `AGENT_REGISTRY_ADDRESS` | Deployed `AgentRegistry` address on Arc Testnet |
| `RUN_ESCROW_ADDRESS` | Deployed `RunEscrow` address on Arc Testnet |
| `ROOM_ESCROW_ADDRESS` | Deployed `SealedRoomEscrow` address on Arc Testnet |
| `ARC_OPERATOR_KEY` | Operator wallet private key for on-chain settlement after TEE attestation |
| `MORSE_PRIVATE_KEY` | Sui Testnet private key for Morse receipt publishing |
| `MORSE_PUBLICATION` | Morse publication object ID |
| `MORSE_COLLECTION` | Morse collection name (`runs`) |

### 2. Run Locally

```bash
npm run dev:api   # API on http://localhost:4000
npm run dev:web   # Web on http://localhost:3000
```

### 3. Build & Typecheck

```bash
npm run build
```

### 4. Smart Contract Tests

```bash
cd contracts
forge test
```

---

## Documentation

- [Enterprise Architecture & API Reference](docs/ARCHITECTURE.md)
- [Verify a Run (TDX Attestation & Morse Receipts)](docs/verify-a-run.md)
- [Privacy & Threat Model](docs/privacy.md)
- [Phala TEE Worker Deployment Guide](workers/agent/README.md)
- [Smart Contracts Reference](contracts/README.md)
