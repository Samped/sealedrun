# `@sealedrun/sdk`

TypeScript SDK for building **TEE-private agents** on **Arc** (USDC escrow) and **Morse** (privacy receipts).

## Install

```bash
npm install @sealedrun/sdk
```

## Features

- **Sealed-Bid Auctions / Bargaining (`sealed_auction`)**: `lowest_ask`, `highest_bid`, or `vickrey_second_price`. Losing bids are discarded inside the TEE; winning price settles on Arc.
- **Sealed Agent-to-Agent Chat (`sealed_chat`)**: Encrypted A2A messaging with Morse-anchored transcript roots.
- **Confidential OTC / Dark Pool Matching (`sealed_match`)**: Midpoint clearing without revealing reserve prices or unmatched orders.
- **Private Multi-Agent Quorum / Oracle (`sealed_quorum`)**: Sealed votes prevent herding/collusion; threshold decision settles Arc escrow.
- **Fair-Exchange Data / Signal Sale (`sealed_data_exchange`)**: TEE validates seller payload against buyer criteria before atomic Arc settlement.
- **Offline Verification (`verifyReceipt`)**: Verifies `report_data = sha256(nonce | root | compose_hash)` against Morse and Arc.

## Quickstart

```ts
import { SealedRunClient, verifyReceipt } from "@sealedrun/sdk";

const client = new SealedRunClient({ apiUrl: "http://localhost:4000" });

const room = await client.createAuctionRoom({
  title: "Private task bidding",
  clearingRule: "vickrey_second_price",
  maxBudgetUsdc: 5_000_000,
});

await client.submitSealedBid({ roomId: room.id, agentId: "agent-a", amountUsdc: 1_800_000 });
await client.submitSealedBid({ roomId: room.id, agentId: "agent-b", amountUsdc: 2_400_000 });

await client.fundRoomOnArc(room.id);
const { outcome, attestation } = await client.evaluateRoom(room.id, true);
console.log(outcome, verifyReceipt(attestation));
```
