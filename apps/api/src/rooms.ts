import { hashPayload, type AttestationBundle } from "@sealedrun/attest";
import { confirmRoomFund, settleRoomOnChain } from "@sealedrun/arc";
import { circleAutonomousFundRoom } from "./agentWallet.js";
import { publishRoomReceipt, type RoomMode } from "@sealedrun/morse";
import { prisma } from "./db.js";
import { LIVE_PHALA_COMPOSE_HASH } from "./templates.js";

export const VALID_ROOM_MODES: RoomMode[] = [
  "sealed_auction",
  "sealed_chat",
  "sealed_match",
  "sealed_quorum",
  "sealed_data_exchange",
];

type EvalResult = {
  outcome: Record<string, unknown>;
  outcome_summary: string;
  transcript_root: string;
  attestation: AttestationBundle;
};

export const DEFAULT_ROOM_PRICE_USDC: Record<RoomMode, number> = {
  sealed_chat: 10_000,           // $0.01 (light)
  sealed_quorum: 20_000,         // $0.02 (medium)
  sealed_auction: 500_000,       // $0.50 (hard)
  sealed_match: 500_000,         // $0.50 (hard)
  sealed_data_exchange: 500_000, // $0.50 (hard)
};

export async function createRoom(input: {
  title: string;
  mode: RoomMode;
  composeHash?: string;
  config?: Record<string, unknown>;
  priceUsdc?: number;
}) {
  return prisma.room.create({
    data: {
      title: input.title,
      mode: input.mode,
      composeHash: input.composeHash || LIVE_PHALA_COMPOSE_HASH,
      configJson: JSON.stringify(input.config ?? {}),
      priceUsdc: input.priceUsdc ?? DEFAULT_ROOM_PRICE_USDC[input.mode],
    },
  });
}

/** Invite a wallet address or email to a private sealed_chat room (creator only). */
export async function inviteToChatRoom(input: {
  roomId: string;
  requester: string;
  invitee: string;
}) {
  const room = await prisma.room.findUnique({ where: { id: input.roomId } });
  if (!room) throw new Error("Room not found");
  if (room.mode !== "sealed_chat") throw new Error("Invites are only supported for private chat rooms");

  const cfg = JSON.parse(room.configJson || "{}") as { creator?: string; members?: string[] };
  const reqNorm = input.requester.trim().toLowerCase();
  const invNorm = input.invitee.trim();
  if (!invNorm) throw new Error("Wallet address or email is required");

  if (cfg.creator && cfg.creator.trim().toLowerCase() !== reqNorm) {
    throw new Error("Only the room creator can invite new members");
  }

  const members = Array.isArray(cfg.members) ? [...cfg.members] : [];
  if (cfg.creator && !members.some((m) => m.toLowerCase() === cfg.creator!.toLowerCase())) {
    members.push(cfg.creator);
  }
  if (!members.some((m) => m.toLowerCase() === invNorm.toLowerCase())) {
    members.push(invNorm);
  }

  return prisma.room.update({
    where: { id: room.id },
    data: { configJson: JSON.stringify({ ...cfg, members }) },
    include: { entries: { orderBy: { createdAt: "asc" } } },
  });
}

/** Revoke a member's access from a private sealed_chat room (host only). */
export async function revokeChatMember(input: {
  roomId: string;
  requester: string;
  member: string;
}) {
  const room = await prisma.room.findUnique({ where: { id: input.roomId } });
  if (!room) throw new Error("Room not found");
  if (room.mode !== "sealed_chat") throw new Error("Member revocation is only supported for chat rooms");

  const cfg = JSON.parse(room.configJson || "{}") as { creator?: string; members?: string[] };
  const creator = (cfg.creator || "").trim().toLowerCase();
  const requester = input.requester.trim().toLowerCase();
  const target = input.member.trim().toLowerCase();

  if (creator && requester !== creator) {
    throw new Error("Only the room host can revoke members");
  }
  if (!target || target === creator) {
    throw new Error("Cannot remove the room host");
  }

  const nextMembers = (cfg.members || []).filter((m) => m.trim().toLowerCase() !== target);
  return prisma.room.update({
    where: { id: room.id },
    data: { configJson: JSON.stringify({ ...cfg, members: nextMembers }) },
    include: { entries: { orderBy: { createdAt: "asc" } } },
  });
}

export async function addRoomEntry(input: {
  roomId: string;
  agentId: string;
  role?: string;
  /** Must be pre-sealed `sealed:v1:...` ciphertext to the TEE worker pubkey. */
  ciphertext?: string;
}) {
  const room = await prisma.room.findUnique({ where: { id: input.roomId } });
  if (!room) throw new Error("Room not found");
  if (room.status === "evaluated" || room.status === "settled") {
    throw new Error("Room is already settled; no further bids accepted");
  }

  // Enforce invite-only access for private sealed_chat rooms
  if (room.mode === "sealed_chat") {
    const chatCfg = JSON.parse(room.configJson || "{}") as { creator?: string; members?: string[] };
    if (Array.isArray(chatCfg.members) && chatCfg.members.length > 0) {
      const allowed = new Set(chatCfg.members.map((m) => m.trim().toLowerCase()));
      if (chatCfg.creator) allowed.add(chatCfg.creator.trim().toLowerCase());
      if (!allowed.has(input.agentId.trim().toLowerCase())) {
        throw new Error("Access denied: you must be invited by the creator to chat in this group");
      }
    }
  }

  // Enforce immutable settlement deadline: reject late bids after settleAt
  const cfg = JSON.parse(room.configJson || "{}") as { settleAt?: string };
  if (cfg.settleAt) {
    const deadlineMs = Date.parse(cfg.settleAt);
    if (Number.isFinite(deadlineMs) && Date.now() > deadlineMs) {
      throw new Error("Bidding window closed (immutable settlement time reached)");
    }
  }

  const ciphertext = input.ciphertext?.trim();
  if (!ciphertext || !ciphertext.startsWith("sealed:v1:")) {
    throw new Error("Entries must be pre-sealed to the TEE worker pubkey (sealed:v1:...)");
  }

  // In sealed auctions and quorums, enforce one active sealed commitment per agentId before close
  if (room.mode === "sealed_auction" || room.mode === "sealed_quorum") {
    await prisma.roomEntry.deleteMany({
      where: { roomId: room.id, agentId: input.agentId, role: input.role || "participant" },
    });
  }

  return prisma.roomEntry.create({
    data: {
      roomId: room.id,
      agentId: input.agentId,
      role: input.role || "participant",
      ciphertext,
      payloadHash: hashPayload(ciphertext),
    },
  });
}

const ROOM_MODE_INDEX: Record<RoomMode, number> = {
  sealed_auction: 0,
  sealed_chat: 1,
  sealed_match: 2,
  sealed_quorum: 3,
  sealed_data_exchange: 4,
};

/** Autonomous A2A funding: user's own agent wallet creates & funds SealedRoomEscrow on Arc with zero popups. */
export async function autonomousFundRoom(roomId: string, userId: string) {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) throw new Error("Room not found");
  if (room.paymentStatus === "funded" || room.paymentStatus === "settled") {
    return { ok: true as const, tx_hash: room.escrowTxHash || `onchain-room:${room.id}`, mode: "live" as const };
  }

  const res = await circleAutonomousFundRoom({
    userId,
    roomId: room.id,
    modeIndex: ROOM_MODE_INDEX[room.mode as RoomMode] ?? 0,
    composeHash: room.composeHash,
    amountUsdcMicro: room.priceUsdc,
  });
  if (!res.ok) return res;

  await prisma.room.update({
    where: { id: room.id },
    data: {
      paymentStatus: "funded",
      status: "funded",
      escrowTxHash: res.tx_hash,
    },
  });
  return res;
}

export async function fundRoom(roomId: string, txHash?: string) {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) throw new Error("Room not found");

  const confirmed = await confirmRoomFund({
    room_id: room.id,
    expected_amount_usdc_micro: room.priceUsdc,
    tx_hash: txHash,
  });
  if (!confirmed.ok) return confirmed;

  await prisma.room.update({
    where: { id: room.id },
    data: {
      paymentStatus: "funded",
      status: "funded",
      escrowTxHash: confirmed.tx_hash,
    },
  });
  return confirmed;
}

export async function evaluateRoom(roomId: string, settleOnArc = true) {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { entries: { orderBy: { createdAt: "asc" } } },
  });
  if (!room) throw new Error("Room not found");

  // Enforce immutable settlement time: cannot settle early before settleAt
  const cfg = JSON.parse(room.configJson || "{}") as { settleAt?: string };
  if (cfg.settleAt) {
    const deadlineMs = Date.parse(cfg.settleAt);
    if (Number.isFinite(deadlineMs) && Date.now() < deadlineMs) {
      const secs = Math.ceil((deadlineMs - Date.now()) / 1000);
      throw new Error(`Immutable settlement time locked (${secs}s remaining until ${cfg.settleAt})`);
    }
  }

  // Paid rooms must be funded in SealedRoomEscrow before the TEE evaluates them.
  if (room.priceUsdc > 0 && room.paymentStatus !== "funded" && room.paymentStatus !== "settled") {
    throw new Error(
      `Room is ${room.paymentStatus}; fund it on Arc (SealedRoomEscrow) before evaluation`,
    );
  }

  const workerUrl = process.env.PHALA_WORKER_URL?.trim();
  if (!workerUrl) {
    throw new Error("PHALA_WORKER_URL is required for room evaluation (fail-closed, no mock fallback)");
  }

  const payload = {
    room_id: room.id,
    mode: room.mode as RoomMode,
    compose_hash: room.composeHash,
    config: JSON.parse(room.configJson || "{}") as Record<string, unknown>,
    entries: room.entries.map((e) => ({
      id: e.id,
      agent_id: e.agentId,
      role: e.role,
      ciphertext: e.ciphertext,
      created_at: e.createdAt.toISOString(),
    })),
  };

  const res = await fetch(`${workerUrl.replace(/\/$/, "")}/room/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(`TEE room evaluation failed: HTTP ${res.status}`);
  }
  const result = (await res.json()) as EvalResult;

  let settleTxHash: string | undefined;
  let paymentStatus = room.paymentStatus;
  if (settleOnArc && room.paymentStatus === "funded") {
    const recipient = String(
      result.outcome.winnerAgentId ||
        result.outcome.sellerAgentId ||
        "",
    );
    const clearingAmount = Number(result.outcome.clearingPriceUsdc ?? room.priceUsdc);
    const settle = await settleRoomOnChain({
      room_id: room.id,
      recipient,
      clearing_amount_usdc_micro: Math.min(clearingAmount, room.priceUsdc),
      transcript_root: result.transcript_root,
      report_data: result.attestation.report_data,
    });
    if (settle.ok) {
      settleTxHash = settle.tx_hash;
      paymentStatus = "settled";
    }
  }

  const morse = await publishRoomReceipt({
    room_id: room.id,
    mode: room.mode as RoomMode,
    bundle: result.attestation,
    participant_count: new Set(room.entries.map((e) => e.agentId)).size,
    outcome_summary: result.outcome_summary,
    arc_tx_hash: settleTxHash ?? room.escrowTxHash ?? null,
  });

  const updated = await prisma.room.update({
    where: { id: room.id },
    data: {
      status: paymentStatus === "settled" ? "settled" : "evaluated",
      paymentStatus,
      settleTxHash: settleTxHash ?? room.settleTxHash,
      resultJson: JSON.stringify(result.outcome),
      transcriptRoot: result.transcript_root,
      attestationJson: JSON.stringify(result.attestation),
      morseUrl: morse.ok ? morse.view_url ?? room.morseUrl : room.morseUrl,
      morseEntry: morse.ok ? morse.entry_name : room.morseEntry,
      evaluatedAt: new Date(),
    },
    include: { entries: true },
  });

  return { room: updated, outcome: result.outcome, attestation: result.attestation, morse };
}
