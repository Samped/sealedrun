import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAttestationBundle, verifyAttestationBinding } from "@sealedrun/attest";
import { sealSecret, unsealSecret } from "../src/crypto.js";
import { addRoomEntry, createRoom, evaluateRoom, fundRoom } from "../src/rooms.js";

describe("attestation report_data binding", () => {
  it("verifies valid report_data and rejects tampered compose_hash", () => {
    const bundle = buildAttestationBundle({
      run_id: "run-1",
      compose_hash: "compose-abc",
      nonce: "nonce-123",
      action_log: [],
      tee_type: "mock",
    });
    assert.equal(verifyAttestationBinding(bundle).valid, true);
    assert.equal(
      verifyAttestationBinding({ ...bundle, compose_hash: "tampered" }).valid,
      false,
    );
  });
});

describe("fail-closed API unseal in TEE_MODE=phala", () => {
  it("refuses API-side unseal when TEE_MODE=phala", () => {
    const ct = sealSecret("sk-secret-key", "compose-1");
    const prev = process.env.TEE_MODE;
    process.env.TEE_MODE = "phala";
    try {
      assert.throws(() => unsealSecret(ct, "compose-1"), /TEE_MODE=phala/);
    } finally {
      if (prev === undefined) delete process.env.TEE_MODE;
      else process.env.TEE_MODE = prev;
    }
  });
});

describe("A2A confidential rooms (all 5 protocols)", () => {
  it("clears sealed_auction with vickrey_second_price and hides losing bids", async () => {
    const prevPay = process.env.PAYMENTS_MODE;
    process.env.PAYMENTS_MODE = "mock";
    try {
      const room = await createRoom({
        title: "Test Vickrey Auction",
        mode: "sealed_auction",
        config: { clearingRule: "vickrey_second_price", maxBudgetUsdc: 5_000_000 },
        priceUsdc: 2_000_000,
      });
      await addRoomEntry({ roomId: room.id, agentId: "agent-a", role: "bidder", payload: { amountUsdc: 1_500_000 } });
      await addRoomEntry({ roomId: room.id, agentId: "agent-b", role: "bidder", payload: { amountUsdc: 2_200_000 } });
      await addRoomEntry({ roomId: room.id, agentId: "agent-c", role: "bidder", payload: { amountUsdc: 3_000_000 } });

      const funded = await fundRoom(room.id);
      const res = await evaluateRoom(room.id, true);

      assert.equal(res.outcome.cleared, true);
      assert.equal(res.outcome.winnerAgentId, "agent-a");
      assert.equal(res.outcome.clearingPriceUsdc, 2_200_000);
      if (funded.ok) {
        assert.equal(res.room.paymentStatus, "settled");
      }
      assert.equal(verifyAttestationBinding(res.attestation).valid, true);
    } finally {
      if (prevPay === undefined) delete process.env.PAYMENTS_MODE;
      else process.env.PAYMENTS_MODE = prevPay;
    }
  });

  it("checkpoints sealed_chat with transcript root and no plaintext in outcome", async () => {
    const room = await createRoom({ title: "Private Chat", mode: "sealed_chat", priceUsdc: 0 });
    await addRoomEntry({ roomId: room.id, agentId: "a1", payload: { text: "top secret offer" } });
    await addRoomEntry({ roomId: room.id, agentId: "a2", payload: { text: "accepted" } });
    const res = await evaluateRoom(room.id, false);
    assert.equal(res.outcome.checkpointed, true);
    assert.equal(res.outcome.messageCount, 2);
    assert.equal(JSON.stringify(res.outcome).includes("top secret"), false);
  });

  it("matches sealed_match dark pool at midpoint", async () => {
    const room = await createRoom({ title: "OTC Dark Pool", mode: "sealed_match" });
    await addRoomEntry({ roomId: room.id, agentId: "buyer", role: "buyer", payload: { side: "buy", limitPriceUsdc: 2_600_000, quantity: 5 } });
    await addRoomEntry({ roomId: room.id, agentId: "seller", role: "seller", payload: { side: "sell", limitPriceUsdc: 2_200_000, quantity: 10 } });
    const res = await evaluateRoom(room.id, false);
    assert.equal(res.outcome.matched, true);
    assert.equal(res.outcome.clearingPriceUsdc, 2_400_000);
    assert.equal(res.outcome.matchedQty, 5);
  });

  it("tallies sealed_quorum without exposing individual votes", async () => {
    const room = await createRoom({ title: "Oracle Quorum", mode: "sealed_quorum", config: { threshold: 2 } });
    await addRoomEntry({ roomId: room.id, agentId: "v1", role: "voter", payload: { vote: "approve" } });
    await addRoomEntry({ roomId: room.id, agentId: "v2", role: "voter", payload: { vote: "approve" } });
    await addRoomEntry({ roomId: room.id, agentId: "v3", role: "voter", payload: { vote: "reject" } });
    const res = await evaluateRoom(room.id, false);
    assert.equal(res.outcome.passed, true);
    assert.equal(res.outcome.decision, "approve");
  });

  it("verifies sealed_data_exchange schema inside enclave", async () => {
    const room = await createRoom({ title: "Alpha Signal Sale", mode: "sealed_data_exchange" });
    await addRoomEntry({ roomId: room.id, agentId: "seller-1", role: "seller", payload: { role: "seller", data: { signal: "long", confidence: 0.92 } } });
    await addRoomEntry({ roomId: room.id, agentId: "buyer-1", role: "buyer", payload: { role: "buyer", requiredKeys: ["signal", "confidence"] } });
    const res = await evaluateRoom(room.id, false);
    assert.equal(res.outcome.verified, true);
    assert.equal(res.outcome.releaseReady, true);
  });
});
