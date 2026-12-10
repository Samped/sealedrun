# SealedRun Enterprise Architecture & API Reference

This document details the cryptographic boundaries, autonomous wallet settlement architecture, TEE attestation verification flow, and REST API surface of **SealedRun**.

---

## 1. Security & Cryptographic Model

### 1.1 Client-Side Hybrid Sealing (`sealed:v1`)
All sensitive payloads — single-run tasks, sealed API keys, auction bids, deal-room messages, dark-pool limit orders, governance ballots, and data-vault datasets — are encrypted in the browser (`apps/web/src/lib/seal.ts`) before transmission:

1. The client fetches the Phala CVM worker's ephemeral **2048-bit RSA-OAEP-256** public key via `GET /v1/tee/pubkey` (cached on the API for 5 minutes).
2. The browser generates a fresh random **256-bit AES-GCM** key and 12-byte IV via WebCrypto.
3. The plaintext payload is encrypted with AES-256-GCM producing ciphertext (`ct`) and authentication tag (`tag`).
4. The AES key is wrapped with the worker's RSA public key (`ek`).
5. The resulting envelope is serialized as:
   ```text
   sealed:v1:<base64(JSON({ ek, iv, tag, ct }))>
   ```

The API control plane (`apps/api`) **cannot decrypt** `sealed:v1` envelopes (`unsealSecret` explicitly throws on the API host). In `TEE_MODE=phala`, the worker (`workers/agent/server.ts`) rejects plaintext inputs and fails closed if hardware attestation is unavailable.

### 1.2 Hardware Intel TDX Attestation & Compose-Hash Binding
For every agent run and room evaluation, the Phala TEE worker:
1. Computes a deterministic Merkle-style root (`action_log_root` or `transcript_root`) over all tool calls or sealed room entries.
2. Generates a fresh 32-byte `nonce`.
3. Computes `report_data = sha256(nonce | root | compose_hash)`.
4. Requests a hardware quote from the local dstack guest agent Unix socket (`/var/run/dstack.sock` via `POST /v1/Attest`, fallback `POST /GetQuote`).
5. Returns the attestation bundle (`quote_hex`, `report_data`, `nonce`, `root`, `compose_hash`, `event_log`).

`packages/attest` verifies both the `report_data` binding and extracts the `compose-hash` entry from the dstack CBOR event log to confirm the exact Docker Compose manifest running inside the enclave.

---

## 2. Autonomous Circle Agent Wallets & Arc Escrow

### 2.1 Per-User Circle Developer-Controlled Wallets
- Authentication uses **Circle User-Controlled Wallets** (Email OTP via Resend SMTP on `sealedrun.site`).
- On sign-in (`GET /v1/wallet/me`), `apps/api/src/agentWallet.ts` automatically provisions a dedicated **Circle Developer-Controlled Wallet** (`EOA` on `ARC-TESTNET`) inside the platform's Circle Wallet Set (`CIRCLE_WALLET_SET_ID`) for that user.
- Each user's wallet is isolated 1-to-1 per account. Users fund their own Agent Wallet address with Arc Testnet USDC.

### 2.2 Single-Call Create & Fund Flow (Zero Popups)
- **Agent Runs (`POST /v1/runs`):**
  1. Creates the run record.
  2. Immediately calls `circleAutonomousFundRun`: checks the user's on-chain USDC balance, executes `USDC.approve(RunEscrow, ...)` and `RunEscrow.fundRun(runIdBytes32, onChainAgentId, amount)` via Circle's Developer-Controlled Wallets API.
  3. If insufficient balance, rolls back the unpaid run and returns `400` with the user's Agent Wallet address and required USDC.
  4. Once funded, dispatches the sealed task to `PHALA_WORKER_URL/run`, verifies the TDX quote, settles `RunEscrow.settleWithReceipt(...)` via the operator wallet, and publishes the receipt to Morse.

- **A2A Rooms (`POST /v1/rooms`, `POST /v1/nft/auctions`):**
  1. Creates the room record.
  2. Immediately calls `circleAutonomousFundRoom`: checks the user's USDC balance, executes `USDC.approve(SealedRoomEscrow, ...)`, `SealedRoomEscrow.createRoom(...)`, and `SealedRoomEscrow.fundRoom(...)`.
  3. Paid rooms cannot be evaluated in the TEE until `paymentStatus` is `funded` or `settled`.
  4. On settlement (`POST /v1/rooms/:id/evaluate` or `POST /v1/nft/auctions/:id/settle`), the TEE evaluates the sealed entries, `SealedRoomEscrow.settleRoom(...)` settles USDC on Arc (refunding unused budget to the requester), and the receipt is anchored to Morse.

---

## 3. REST API Reference

Base URL (local): `http://localhost:4000`

### Health & TEE Status
- `GET /health` — API health, `tee_mode`, and live Arc contract addresses.
- `GET /v1/tee/status` — Live Phala CVM worker health, `quote_ready` status, and pinned compose hash.
- `GET /v1/tee/pubkey` — Ephemeral RSA-OAEP-256 public key (PEM) for client-side sealing.
- `GET /v1/payments/config` — Public Arc Testnet RPC, explorer, USDC, and escrow contract addresses.

### Authentication & Per-User Agent Wallet
- `POST /v1/auth/circle/session` — Exchange verified Circle Email OTP session for a SealedRun bearer token.
- `POST /v1/auth/logout` — Revoke current session token.
- `GET /v1/wallet/me` *(auth)* — Auto-provisions and returns the signed-in user's Circle Agent Wallet address, ID, and live Arc Testnet USDC balance.

### Enterprise Agent Store & Custom Agents
- `GET /v1/catalog/agents` — Lists all 8 enterprise catalog agents with `category`, `tagline`, `capabilities`, `benchmark`, `required_secrets`, `allowed_hosts`, `sla_summary`, and `price_usdc_display`.
- `GET /v1/agents` *(auth)* — Lists the signed-in user's custom agents.
- `POST /v1/agents` *(auth)* — Publish a custom agent profile pinned to a template and policy.
- `POST /v1/agents/:id/secrets` *(auth)* — Store a pre-sealed (`sealed:v1:...`) API secret (e.g. `OPENAI_API_KEY`, `API_BEARER_TOKEN`, `WEBHOOK_SIGNING_SECRET`).

### Agent Runs
- `GET /v1/runs` *(auth)* — List runs for the signed-in user.
- `POST /v1/runs` *(auth)* — Create, auto-fund via Circle Agent Wallet, and launch a sealed run in the Phala TEE.
- `GET /v1/runs/:id` *(auth)* — Inspect run status, formatted output summary, action log, TDX attestation bundle, Arc tx hashes, and Morse receipt URL.
- `POST /v1/runs/:id/fund-autonomous` *(auth)* — Retry autonomous Circle Agent Wallet funding for an unpaid run.

### Confidential A2A Rooms & Private NFT Auctions
- `GET /v1/rooms?viewer=<id>` — List accessible rooms (filters invite-only Deal Rooms by `viewer`).
- `POST /v1/rooms` *(auth)* — Create and auto-fund a confidential room (`sealed_auction`, `sealed_chat`, `sealed_match`, `sealed_quorum`, `sealed_data_exchange`).
- `GET /v1/rooms/:id` — Inspect room metadata, commitment hashes, and attested outcome.
- `POST /v1/rooms/:id/entries` — Submit a pre-sealed (`sealed:v1:...`) bid, message, order, ballot, or dataset.
- `POST /v1/rooms/:id/invite` — Host invites a wallet address or email to a Confidential Deal Room.
- `DELETE /v1/rooms/:id/members` *(auth)* — Host revokes a member's access from a Confidential Deal Room.
- `POST /v1/rooms/:id/evaluate` — Trigger Phala TEE evaluation, Arc `SealedRoomEscrow` settlement, and Morse receipt anchoring (enforces `settleAt` lock and funded status).
- `GET /v1/nft/lookup?contract=0x...&token_id=...&chain=arc-testnet` — Live on-chain ERC-721 verification and metadata lookup.
- `POST /v1/nft/auctions` *(auth)* — Create and auto-fund a private sealed-bid NFT auction with immutable `settle_at`.
- `POST /v1/nft/auctions/:id/bid` — Submit a pre-sealed private bid to an NFT auction.
- `POST /v1/nft/auctions/:id/settle` — Settle an NFT auction in the Phala TEE after its immutable `settleAt` timestamp.

---

## 4. Worker Deployment (Phala Cloud dstack CVM)

1. Build and push the worker image:
   ```bash
   cd workers/agent
   docker build -t ghcr.io/<org>/sealedrun-worker:latest .
   docker push ghcr.io/<org>/sealedrun-worker:latest
   ```
2. Pin the pushed `sha256` digest in [`workers/agent/docker-compose.phala.yml`](../workers/agent/docker-compose.phala.yml).
3. Deploy or upgrade the CVM in Phala Cloud using `docker-compose.phala.yml`.
4. Verify `/health` on the CVM URL reports `"quote_ready": true` and `"tee_mode": "phala"`.
