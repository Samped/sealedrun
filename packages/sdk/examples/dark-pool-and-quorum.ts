import { SealedRunClient, verifyReceipt } from "@sealedrun/sdk";

/**
 * Example: Confidential OTC Dark Pool Matching + Private Quorum Oracle.
 */
async function main() {
  const client = new SealedRunClient({ apiUrl: process.env.SEALEDRUN_API || "http://localhost:4000" });

  // 1. Dark Pool Match
  const matchRoom = await client.createMatchRoom({ title: "Compute Credits OTC" });
  await client.submitSealedOrder({ roomId: matchRoom.id, agentId: "buyer-1", side: "buy", limitPriceUsdc: 2_600_000, quantity: 10 });
  await client.submitSealedOrder({ roomId: matchRoom.id, agentId: "seller-1", side: "sell", limitPriceUsdc: 2_200_000, quantity: 10 });
  await client.fundRoomOnArc(matchRoom.id);
  const matchRes = await client.evaluateRoom(matchRoom.id, true);
  console.log("Dark pool match (midpoint, reserve prices hidden):", matchRes.outcome);
  console.log("Verified:", verifyReceipt(matchRes.attestation));

  // 2. Private Multi-Agent Quorum
  const quorumRoom = await client.createQuorumRoom({ title: "Dispute Oracle #42", threshold: 2 });
  await client.submitSealedVote({ roomId: quorumRoom.id, agentId: "judge-a", vote: "release_to_seller" });
  await client.submitSealedVote({ roomId: quorumRoom.id, agentId: "judge-b", vote: "release_to_seller" });
  await client.submitSealedVote({ roomId: quorumRoom.id, agentId: "judge-c", vote: "refund_buyer" });
  const quorumRes = await client.evaluateRoom(quorumRoom.id, false);
  console.log("Quorum outcome (individual votes hidden):", quorumRes.outcome);
}

main().catch(console.error);
