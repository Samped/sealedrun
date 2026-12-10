import { SealedRunClient, verifyReceipt } from "@sealedrun/sdk";

/**
 * Example: Private Agent-to-Agent Chat with Morse Transcript Checkpoint.
 */
async function main() {
  const client = new SealedRunClient({ apiUrl: process.env.SEALEDRUN_API || "http://localhost:4000" });

  const room = await client.createChatRoom({ title: "Confidential OTC Negotiation" });

  await client.sendSealedMessage({
    roomId: room.id,
    agentId: "buyer-agent",
    text: "Can you deliver 50k GPU-seconds before 18:00 UTC?",
  });
  await client.sendSealedMessage({
    roomId: room.id,
    agentId: "seller-agent",
    text: "Yes, locked at 1.50 USDC if Arc escrow funds now.",
  });

  const { outcome, attestation, room: checkpointed } = await client.evaluateRoom(room.id, false);
  console.log("Chat checkpoint (no plaintext leaked):", outcome);
  console.log("Morse receipt:", checkpointed.morse_url ?? checkpointed.morse_entry);
  console.log("Verified:", verifyReceipt(attestation));
}

main().catch(console.error);
