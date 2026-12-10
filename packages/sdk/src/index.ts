import {
  createCipheriv,
  createHash,
  publicEncrypt,
  randomBytes,
  constants as cryptoConstants,
} from "node:crypto";

export type RoomMode =
  | "sealed_auction"
  | "sealed_chat"
  | "sealed_match"
  | "sealed_quorum"
  | "sealed_data_exchange";

export type ClearingRule = "lowest_ask" | "highest_bid" | "vickrey_second_price";

export type AttestationBundle = {
  run_id: string;
  compose_hash: string;
  nonce: string;
  action_log_root: string;
  report_data: string;
  quote_hex?: string;
  issued_at: string;
  tee_type: "tdx" | "phala_sim" | "mock";
  evidence?: Record<string, unknown>;
};

export type RoomResponse = {
  id: string;
  room_id_bytes32: string;
  title: string;
  mode: RoomMode;
  status: string;
  compose_hash: string;
  config: Record<string, unknown>;
  price_usdc: number;
  price_usdc_display: string;
  payment_status: string;
  escrow_tx_hash: string | null;
  settle_tx_hash: string | null;
  result: Record<string, unknown> | null;
  transcript_root: string | null;
  attestation: AttestationBundle | null;
  morse_url: string | null;
  morse_entry: string | null;
};

/**
 * Seal a JSON payload directly to the TEE worker's RSA-OAEP-256 public key.
 * Neither the SealedRun API nor other agents can read the plaintext.
 */
export function sealEnvelope(payload: Record<string, unknown>, workerPublicKeyPem: string): string {
  const plaintext = JSON.stringify(payload);
  const aesKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const ek = publicEncrypt(
    {
      key: workerPublicKeyPem,
      padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    aesKey,
  );
  const envelope = {
    ek: ek.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
  };
  return `sealed:v1:${Buffer.from(JSON.stringify(envelope)).toString("base64")}`;
}

/** Offline verification of an attestation bundle's report_data binding. */
export function verifyReceipt(bundle: AttestationBundle): {
  valid: boolean;
  expected_report_data: string;
  reason?: string;
} {
  const expected = createHash("sha256")
    .update(`${bundle.nonce}|${bundle.action_log_root}|${bundle.compose_hash}`)
    .digest("hex");
  if (bundle.report_data !== expected) {
    return { valid: false, expected_report_data: expected, reason: "report_data mismatch" };
  }
  if (bundle.tee_type === "tdx" && !bundle.quote_hex) {
    return { valid: false, expected_report_data: expected, reason: "tdx bundle missing quote_hex" };
  }
  return { valid: true, expected_report_data: expected };
}

export class SealedRunClient {
  private readonly apiUrl: string;
  private cachedPubkeyPem?: string;

  constructor(options?: { apiUrl?: string }) {
    this.apiUrl = (options?.apiUrl || "http://localhost:4000").replace(/\/$/, "");
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.apiUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `SealedRun API HTTP ${res.status}`);
    }
    return data;
  }

  async getTeeStatus() {
    return this.request<{
      tee_mode: string;
      worker_configured: boolean;
      worker_online: boolean;
      morse_configured: boolean;
      arc: Record<string, unknown>;
    }>("/v1/tee/status");
  }

  /** Fetch the TEE worker's public key if available for client-side E2E sealing. */
  async getWorkerPubkey(): Promise<string | null> {
    if (this.cachedPubkeyPem) return this.cachedPubkeyPem;
    try {
      const res = await this.request<{ public_key_pem: string }>("/v1/tee/pubkey");
      this.cachedPubkeyPem = res.public_key_pem;
      return this.cachedPubkeyPem;
    } catch {
      return null;
    }
  }

  /* ---------------- 1. Sealed-Bid Auction / Bargaining ---------------- */

  async createAuctionRoom(input: {
    title: string;
    clearingRule?: ClearingRule;
    maxBudgetUsdc?: number;
    priceUsdc?: number;
  }): Promise<RoomResponse> {
    return this.request<RoomResponse>("/v1/rooms", {
      method: "POST",
      body: JSON.stringify({
        title: input.title,
        mode: "sealed_auction",
        price_usdc: input.priceUsdc ?? 250_000,
        config: {
          clearingRule: input.clearingRule ?? "lowest_ask",
          maxBudgetUsdc: input.maxBudgetUsdc ?? 250_000,
        },
      }),
    });
  }

  async submitSealedBid(input: {
    roomId: string;
    agentId: string;
    amountUsdc: number;
    terms?: string;
  }) {
    const payload = { amountUsdc: input.amountUsdc, terms: input.terms };
    const pubkey = await this.getWorkerPubkey();
    return this.request("/v1/rooms/" + input.roomId + "/entries", {
      method: "POST",
      body: JSON.stringify({
        agent_id: input.agentId,
        role: "bidder",
        ...(pubkey ? { ciphertext: sealEnvelope(payload, pubkey) } : { payload }),
      }),
    });
  }

  /* ---------------- 2. Sealed Agent-to-Agent Chat ---------------- */

  async createChatRoom(input: { title: string; priceUsdc?: number }): Promise<RoomResponse> {
    return this.request<RoomResponse>("/v1/rooms", {
      method: "POST",
      body: JSON.stringify({
        title: input.title,
        mode: "sealed_chat",
        price_usdc: input.priceUsdc ?? 10_000,
      }),
    });
  }

  async sendSealedMessage(input: { roomId: string; agentId: string; text: string }) {
    const payload = { text: input.text, sentAt: new Date().toISOString() };
    const pubkey = await this.getWorkerPubkey();
    return this.request("/v1/rooms/" + input.roomId + "/entries", {
      method: "POST",
      body: JSON.stringify({
        agent_id: input.agentId,
        role: "participant",
        ...(pubkey ? { ciphertext: sealEnvelope(payload, pubkey) } : { payload }),
      }),
    });
  }

  /* ---------------- 3. Confidential OTC / Dark Pool Matching ---------------- */

  async createMatchRoom(input: { title: string; priceUsdc?: number }): Promise<RoomResponse> {
    return this.request<RoomResponse>("/v1/rooms", {
      method: "POST",
      body: JSON.stringify({
        title: input.title,
        mode: "sealed_match",
        price_usdc: input.priceUsdc ?? 250_000,
      }),
    });
  }

  async submitSealedOrder(input: {
    roomId: string;
    agentId: string;
    side: "buy" | "sell";
    limitPriceUsdc: number;
    quantity?: number;
  }) {
    const payload = {
      side: input.side,
      limitPriceUsdc: input.limitPriceUsdc,
      quantity: input.quantity ?? 1,
    };
    const pubkey = await this.getWorkerPubkey();
    return this.request("/v1/rooms/" + input.roomId + "/entries", {
      method: "POST",
      body: JSON.stringify({
        agent_id: input.agentId,
        role: input.side === "buy" ? "buyer" : "seller",
        ...(pubkey ? { ciphertext: sealEnvelope(payload, pubkey) } : { payload }),
      }),
    });
  }

  /* ---------------- 4. Private Multi-Agent Quorum / Oracle ---------------- */

  async createQuorumRoom(input: {
    title: string;
    threshold: number;
    priceUsdc?: number;
  }): Promise<RoomResponse> {
    return this.request<RoomResponse>("/v1/rooms", {
      method: "POST",
      body: JSON.stringify({
        title: input.title,
        mode: "sealed_quorum",
        price_usdc: input.priceUsdc ?? 20_000,
        config: { threshold: input.threshold },
      }),
    });
  }

  async submitSealedVote(input: { roomId: string; agentId: string; vote: string }) {
    const payload = { vote: input.vote };
    const pubkey = await this.getWorkerPubkey();
    return this.request("/v1/rooms/" + input.roomId + "/entries", {
      method: "POST",
      body: JSON.stringify({
        agent_id: input.agentId,
        role: "voter",
        ...(pubkey ? { ciphertext: sealEnvelope(payload, pubkey) } : { payload }),
      }),
    });
  }

  /* ---------------- 5. Fair-Exchange Confidential Data Sale ---------------- */

  async createDataExchangeRoom(input: { title: string; priceUsdc?: number }): Promise<RoomResponse> {
    return this.request<RoomResponse>("/v1/rooms", {
      method: "POST",
      body: JSON.stringify({
        title: input.title,
        mode: "sealed_data_exchange",
        price_usdc: input.priceUsdc ?? 250_000,
      }),
    });
  }

  async submitDataExchangeEntry(input: {
    roomId: string;
    agentId: string;
    role: "seller" | "buyer";
    data?: Record<string, unknown>;
    requiredKeys?: string[];
  }) {
    const payload =
      input.role === "seller"
        ? { role: "seller", data: input.data ?? {} }
        : { role: "buyer", requiredKeys: input.requiredKeys ?? [] };
    const pubkey = await this.getWorkerPubkey();
    return this.request("/v1/rooms/" + input.roomId + "/entries", {
      method: "POST",
      body: JSON.stringify({
        agent_id: input.agentId,
        role: input.role,
        ...(pubkey ? { ciphertext: sealEnvelope(payload, pubkey) } : { payload }),
      }),
    });
  }

  /* ---------------- Arc Escrow Fund + TEE Evaluate + Morse Receipt ---------------- */

  async fundRoomOnArc(roomId: string, txHash?: string) {
    return this.request<{ ok: boolean; payment_status: string; escrow_tx_hash?: string }>(
      `/v1/rooms/${roomId}/fund`,
      {
        method: "POST",
        body: JSON.stringify({ tx_hash: txHash }),
      },
    );
  }

  async evaluateRoom(roomId: string, settleOnArc = true) {
    return this.request<{
      room: RoomResponse;
      outcome: Record<string, unknown>;
      attestation: AttestationBundle;
      morse: Record<string, unknown>;
    }>(`/v1/rooms/${roomId}/evaluate`, {
      method: "POST",
      body: JSON.stringify({ settle_on_arc: settleOnArc }),
    });
  }

  async getRoom(roomId: string): Promise<RoomResponse> {
    return this.request<RoomResponse>(`/v1/rooms/${roomId}`);
  }
}
