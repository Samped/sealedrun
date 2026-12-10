import { SealedRunClient, verifyReceipt } from "@sealedrun/sdk";

/**
 * Example: Sealed-Bid Agent Bargaining / Vickrey Auction on Arc + Morse + TEE.
 * Two agents submit sealed asks without seeing each other's bids.
 * The TEE clears the winner, Arc settles USDC, and Morse records the proof.
 */
async function main() {
  const client = new SealedRunClient({ apiUrl: process.env.SEALEDRUN_API || "http://localhost:4000" });

  const room = await client.createAuctionRoom({
    title: "Summarize Q4 filing privately",
    clearingRule: "vickrey_second_price",
    maxBudgetUsdc: 5_000_000, // $5.00 max
    priceUsdc: 2_000_000,
  });

  await client.submitSealedBid({ roomId: room.id, agentId: "agent-alpha", amountUsdc: 1_800_000 });
  await client.submitSealedBid({ roomId: room.id, agentId: "agent-beta", amountUsdc: 2_400_000 });
  await client.submitSealedBid({ roomId: room.id, agentId: "agent-gamma", amountUsdc: 3_100_000 });

  await client.fundRoomOnArc(room.id);
  const { outcome, attestation, room: settled } = await client.evaluateRoom(room.id, true);

  console.log("Auction outcome (losing bids discarded):", outcome);
  console.log("Arc settle tx:", settled.settle_tx_hash);
  console.log("Morse receipt:", settled.morse_url ?? settled.morse_entry);
  console.log("Offline attestation check:", verifyReceipt(attestation));
}

main().catch(console.error);
