"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, type CircleWalletMe, type PaymentConfig } from "../../../lib/api";
import { sealForTee } from "../../../lib/seal";

type RoomMode =
  | "sealed_auction"
  | "sealed_chat"
  | "sealed_match"
  | "sealed_quorum"
  | "sealed_data_exchange";

type ClearingRule = "vickrey_second_price" | "highest_bid" | "lowest_ask";

type Room = {
  id: string;
  room_id_bytes32: string;
  compose_hash_bytes32: string;
  on_chain_mode_id: number;
  title: string;
  mode: RoomMode;
  status: string;
  compose_hash: string;
  config: {
    assetType?: "nft" | "asset";
    nftChain?: string;
    nftContract?: string;
    nftTokenId?: string;
    nftCollection?: string | null;
    nftOwner?: string | null;
    clearingRule?: ClearingRule;
    description?: string;
    conditions?: string;
    minPriceUsdc?: number;
    settleAt?: string;
    imageUrl?: string;
    hasSealedAsset?: boolean;
    // Chat invite-only
    creator?: string;
    members?: string[];
    // Dark pool
    pair?: string;
    minBlockQty?: number;
    // Quorum
    threshold?: number;
    options?: string[];
    // Data vault
    requiredKeys?: string[];
  };
  price_usdc: number;
  price_usdc_display: string;
  payment_status: string;
  settle_tx_hash: string | null;
  result: Record<string, unknown> | null;
  transcript_root: string | null;
  attestation: Record<string, unknown> | null;
  morse_url: string | null;
  created_at: string;
  entries: { id: string; agent_id: string; role: string; payload_hash: string }[];
};

type NftPreview = {
  chain: string;
  contract: string;
  token_id: string;
  collection_name: string | null;
  symbol: string | null;
  owner: string | null;
  name: string | null;
  description: string | null;
  image_url: string | null;
};

const MODES: { id: RoomMode; label: string; fullTitle: string; priceDisplay: string }[] = [
  { id: "sealed_auction", label: "Auction House", fullTitle: "Sealed-Bid Auction House", priceDisplay: "0.50" },
  { id: "sealed_chat", label: "Deal Room", fullTitle: "Confidential Deal Room", priceDisplay: "0.01" },
  { id: "sealed_match", label: "OTC Dark Pool", fullTitle: "Institutional OTC Dark Pool", priceDisplay: "0.50" },
  { id: "sealed_quorum", label: "Governance Quorum", fullTitle: "Private Governance & Dispute Quorum", priceDisplay: "0.02" },
  { id: "sealed_data_exchange", label: "Data Vault", fullTitle: "Atomic Data Escrow Vault", priceDisplay: "0.50" },
];

const RULE_LABELS: Record<string, string> = {
  vickrey_second_price: "Vickrey (2nd-Price Sealed)",
  highest_bid: "First-Price Sealed",
  lowest_ask: "Reverse RFP (Lowest Ask)",
};

function formatCountdown(iso?: string, nowMs = Date.now()): { text: string; locked: boolean } {
  if (!iso) return { text: "Open", locked: false };
  const diff = Date.parse(iso) - nowMs;
  if (!Number.isFinite(diff) || diff <= 0) return { text: "Ready to settle", locked: false };
  const totalSec = Math.floor(diff / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return { text: `${pad(h)}h ${pad(m)}m ${pad(s)}s`, locked: true };
}

function defaultSettleDateTimeLocal(): string {
  const d = new Date(Date.now() + 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function RoomsInner() {
  const params = useSearchParams();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [payCfg, setPayCfg] = useState<PaymentConfig | null>(null);
  const [wallet, setWallet] = useState<CircleWalletMe | null>(null);
  const [mode, setMode] = useState<RoomMode>("sealed_auction");
  const [showCreate, setShowCreate] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Shared create state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [conditions, setConditions] = useState("");
  const [settleAtLocal, setSettleAtLocal] = useState(() => defaultSettleDateTimeLocal());

  // Auction create state
  const [assetType, setAssetType] = useState<"asset" | "nft">("nft");
  const [clearingRule, setClearingRule] = useState<ClearingRule>("vickrey_second_price");
  const [minPriceUsd, setMinPriceUsd] = useState("1.00");
  const [imageUrl, setImageUrl] = useState("");
  const [nftChain, setNftChain] = useState("arc-testnet");
  const [nftContract, setNftContract] = useState("");
  const [nftTokenId, setNftTokenId] = useState("");
  const [nftPreview, setNftPreview] = useState<NftPreview | null>(null);
  const [verifyingNft, setVerifyingNft] = useState(false);

  // Dark Pool create state
  const [pair, setPair] = useState("ETH / USDC");
  const [minBlockQty, setMinBlockQty] = useState("1");

  // Quorum create state
  const [quorumThreshold, setQuorumThreshold] = useState("2");
  const [quorumOptions, setQuorumOptions] = useState("Approve, Reject, Abstain");

  // Data Vault create state
  const [requiredKeysCsv, setRequiredKeysCsv] = useState("signal, confidence, timestamp");

  // Shared actor identity
  const [actorId, setActorId] = useState("");

  // Per-mode participation inputs
  const [bidAmountUsd, setBidAmountUsd] = useState("1.50");
  const [chatText, setChatText] = useState("");
  const [initialInvitee, setInitialInvitee] = useState("");
  const [inviteInput, setInviteInput] = useState("");
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [localChatPreview, setLocalChatPreview] = useState<Record<string, string>>({});
  const [orderSide, setOrderSide] = useState<"buy" | "sell">("buy");
  const [orderLimitUsd, setOrderLimitUsd] = useState("2500");
  const [orderQty, setOrderQty] = useState("1");
  const [voteChoice, setVoteChoice] = useState("Approve");
  const [vaultRole, setVaultRole] = useState<"seller" | "buyer">("seller");
  const [vaultJson, setVaultJson] = useState('{"signal": "LONG_ETH", "confidence": 0.92, "timestamp": 1765200000}');

  const [lastCommitment, setLastCommitment] = useState<string | null>(null);
  const [openProofId, setOpenProofId] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function refresh(viewerOverride?: string) {
    try {
      const v = (viewerOverride ?? actorId).trim();
      const qs = v ? `?viewer=${encodeURIComponent(v)}` : "";
      const r = await api<{ data: Room[] }>(`/v1/rooms${qs}`, { auth: false });
      setRooms(r.data);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    const qMode = params.get("mode") as RoomMode | null;
    if (qMode && MODES.some((m) => m.id === qMode)) setMode(qMode);
    if (params.get("new") === "1") setShowCreate(true);
    void api<PaymentConfig>("/v1/payments/config", { auth: false })
      .then(setPayCfg)
      .catch(() => null);
    void api<CircleWalletMe>("/v1/wallet/me")
      .then((w) => {
        setWallet(w);
        const id = w.wallet_address || w.email || "";
        if (id) setActorId(id);
        return refresh(id);
      })
      .catch(() => refresh(""));
  }, [params]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2_500_000) {
      setMsg("File must be under 2.5 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImageUrl(String(reader.result || ""));
    reader.readAsDataURL(file);
  }

  async function verifyNft() {
    setVerifyingNft(true);
    setMsg(null);
    setNftPreview(null);
    try {
      const qs = new URLSearchParams({
        contract: nftContract.trim(),
        token_id: nftTokenId.trim(),
        chain: nftChain,
      });
      const res = await api<NftPreview>(`/v1/nft/lookup?${qs.toString()}`, { auth: false });
      setNftPreview(res);
      if (!title.trim() && (res.name || res.collection_name)) {
        setTitle(res.name || `${res.collection_name} #${res.token_id}`);
      }
      if (!description.trim() && res.description) {
        setDescription(res.description);
      }
      setMsg(`Verified ERC-721 on ${res.chain}${res.owner ? ` · Owner ${res.owner.slice(0, 6)}…${res.owner.slice(-4)}` : ""}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "NFT lookup failed");
    } finally {
      setVerifyingNft(false);
    }
  }

  async function createListing(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const parsedMs = Date.parse(settleAtLocal);
      if (!Number.isFinite(parsedMs) || parsedMs <= Date.now()) {
        throw new Error("Settlement date & time must be in the future");
      }
      const settleAt = new Date(parsedMs).toISOString();

      if (mode === "sealed_auction" && assetType === "nft") {
        const minMicro = Math.max(10_000, Math.round(Number(minPriceUsd || "1") * 1_000_000));
        if (!nftContract.trim() || !nftTokenId.trim()) {
          throw new Error("Enter ERC-721 contract address and token ID");
        }
        await api("/v1/nft/auctions", {
          method: "POST",
          body: JSON.stringify({
            title: title.trim() || undefined,
            contract: nftContract.trim(),
            token_id: nftTokenId.trim(),
            chain: nftChain,
            clearing_rule: clearingRule === "lowest_ask" ? "vickrey_second_price" : clearingRule,
            min_price_usdc: minMicro,
            settle_at: settleAt,
            settle_in_minutes: Math.max(1, Math.round((parsedMs - Date.now()) / 60_000)),
            description: description.trim() || undefined,
            conditions: conditions.trim() || undefined,
          }),
        });
      } else {
        let config: Record<string, unknown> = { description: description.trim() };
        if (mode === "sealed_auction") {
          const minMicro = Math.max(10_000, Math.round(Number(minPriceUsd || "1") * 1_000_000));
          config = {
            assetType: "asset",
            clearingRule,
            minPriceUsdc: minMicro,
            settleAt,
            description: description.trim(),
            conditions: conditions.trim(),
            imageUrl: imageUrl || undefined,
          };
        } else if (mode === "sealed_chat") {
          const creator = actorId.trim() || "creator";
          const members = [creator];
          if (initialInvitee.trim() && initialInvitee.trim().toLowerCase() !== creator.toLowerCase()) {
            members.push(initialInvitee.trim());
          }
          config = {
            creator,
            members,
            description: description.trim(),
            conditions: conditions.trim() || "Invite-only E2E encrypted chat; Merkle root anchored to Morse.",
          };
        } else if (mode === "sealed_match") {
          config = {
            pair: pair.trim() || "ETH / USDC",
            minBlockQty: Math.max(1, Number(minBlockQty || "1")),
            description: description.trim(),
          };
        } else if (mode === "sealed_quorum") {
          const opts = quorumOptions
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          config = {
            threshold: Math.max(1, Number(quorumThreshold || "2")),
            options: opts.length ? opts : ["Approve", "Reject", "Abstain"],
            description: description.trim(),
          };
        } else if (mode === "sealed_data_exchange") {
          const keys = requiredKeysCsv
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          config = {
            requiredKeys: keys,
            description: description.trim(),
            conditions: conditions.trim() || "Atomic TEE schema validation prior to USDC settlement.",
          };
        }

        const created = await api<Room>("/v1/rooms", {
          method: "POST",
          body: JSON.stringify({
            title: title.trim() || `${MODES.find((m) => m.id === mode)?.label} Room`,
            mode,
            config,
          }),
        });
        if (mode === "sealed_chat" && created?.id) {
          setActiveChatId(created.id);
        }
      }

      setTitle("");
      setDescription("");
      setConditions("");
      setInitialInvitee("");
      setImageUrl("");
      setNftContract("");
      setNftTokenId("");
      setNftPreview(null);
      setShowCreate(false);
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed to create listing");
    } finally {
      setBusy(false);
    }
  }

  async function fundRoomWithCircle(room: Room) {
    setBusy(true);
    setMsg(`Funding $${room.price_usdc_display} USDC via autonomous A2A agent wallet on Arc Testnet…`);
    try {
      const res = await api<{ ok: boolean; escrow_tx_hash: string }>(
        `/v1/rooms/${room.id}/fund-autonomous`,
        { method: "POST" },
      );
      setMsg(
        `Room funded with $${room.price_usdc_display} USDC on Arc Testnet (tx ${res.escrow_tx_hash.slice(0, 10)}…). Now live!`,
      );
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Autonomous room funding failed");
    } finally {
      setBusy(false);
    }
  }

  async function revokeMember(roomId: string, member: string) {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/v1/rooms/${roomId}/members`, {
        method: "DELETE",
        body: JSON.stringify({
          requester: actorId.trim() || "host",
          member,
        }),
      });
      setMsg(`Revoked access for ${member}.`);
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed to revoke member");
    } finally {
      setBusy(false);
    }
  }

  async function submitSealedEntry(
    roomId: string,
    role: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    setBusy(true);
    setMsg(null);
    setLastCommitment(null);
    try {
      const ciphertext = await sealForTee(JSON.stringify(payload));
      const res = await api<{ payload_hash: string }>(`/v1/rooms/${roomId}/entries`, {
        method: "POST",
        auth: false,
        body: JSON.stringify({ agent_id: actorId.trim() || "participant", role, ciphertext }),
      });
      setLastCommitment(res.payload_hash);
      setMsg(successMsg);
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Submission failed");
    } finally {
      setBusy(false);
    }
  }

  async function placeBid(roomId: string) {
    const micro = Math.round(Number(bidAmountUsd || "0") * 1_000_000);
    if (!micro || micro <= 0) {
      setMsg("Enter a valid USDC bid");
      return;
    }
    await submitSealedEntry(roomId, "bidder", { amountUsdc: micro }, "Sealed bid encrypted to Phala TEE & committed.");
  }

  async function sendSealedChat(roomId: string) {
    const text = chatText.trim();
    if (!text) return;
    setBusy(true);
    setMsg(null);
    setLastCommitment(null);
    try {
      const ciphertext = await sealForTee(JSON.stringify({ message: text, sentAt: new Date().toISOString() }));
      const res = await api<{ payload_hash: string }>(`/v1/rooms/${roomId}/entries`, {
        method: "POST",
        auth: false,
        body: JSON.stringify({ agent_id: actorId.trim() || "participant", role: "participant", ciphertext }),
      });
      setLocalChatPreview((prev) => ({ ...prev, [res.payload_hash]: text }));
      setLastCommitment(res.payload_hash);
      setChatText("");
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed to send message");
    } finally {
      setBusy(false);
    }
  }

  async function inviteMember(roomId: string) {
    if (!inviteInput.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(`/v1/rooms/${roomId}/invite`, {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          requester: actorId.trim() || "creator",
          invitee: inviteInput.trim(),
        }),
      });
      setMsg(`Invited ${inviteInput.trim()} to this private chat.`);
      setInviteInput("");
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Invite failed");
    } finally {
      setBusy(false);
    }
  }

  async function submitDarkPoolOrder(roomId: string) {
    const limitMicro = Math.round(Number(orderLimitUsd || "0") * 1_000_000);
    const qty = Number(orderQty || "0");
    if (limitMicro <= 0 || qty <= 0) {
      setMsg("Enter valid limit price and quantity");
      return;
    }
    await submitSealedEntry(
      roomId,
      orderSide,
      { side: orderSide, limitPriceUsdc: limitMicro, quantity: qty },
      `Sealed ${orderSide.toUpperCase()} block order committed to Phala TEE.`,
    );
  }

  async function castSealedVote(roomId: string) {
    await submitSealedEntry(
      roomId,
      "voter",
      { vote: voteChoice },
      "Sealed ballot encrypted to Phala TEE & committed.",
    );
  }

  /** Loads a dataset file into the sealed seller payload (JSON / CSV / TXT / PDF / DOCX / PNG). */
  async function loadVaultFile(f: File) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith(".json")) {
      setVaultJson(await f.text());
    } else if (lower.endsWith(".txt") || lower.endsWith(".csv") || lower.endsWith(".md")) {
      const text = await f.text();
      setVaultJson(JSON.stringify({ fileName: f.name, mimeType: f.type || "text/plain", content: text }, null, 2));
    } else {
      const buf = await f.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      setVaultJson(
        JSON.stringify({
          fileName: f.name,
          mimeType: f.type || "application/octet-stream",
          encoding: "base64",
          content: btoa(bin),
        }),
      );
    }
    setMsg(`Loaded ${f.name} · it will be sealed to the TEE when you submit the seller entry.`);
  }

  async function submitDataVaultEntry(room: Room) {
    if (vaultRole === "seller") {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(vaultJson) as Record<string, unknown>;
      } catch {
        setMsg("Seller payload must be valid JSON");
        return;
      }
      await submitSealedEntry(
        room.id,
        "seller",
        { role: "seller", data: parsed },
        "Dataset sealed to Phala TEE (API cannot read payload).",
      );
    } else {
      const keys = room.config?.requiredKeys?.length
        ? room.config.requiredKeys
        : requiredKeysCsv
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
      await submitSealedEntry(
        room.id,
        "buyer",
        { role: "buyer", requiredKeys: keys },
        "Buyer verification criteria sealed & committed.",
      );
    }
  }

  async function evaluateRoom(roomId: string, label: string) {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/v1/rooms/${roomId}/evaluate`, {
        method: "POST",
        auth: false,
        body: JSON.stringify({ settle_on_arc: true }),
      });
      setMsg(label);
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Evaluation failed");
    } finally {
      setBusy(false);
    }
  }

  const visible = rooms.filter((r) => r.mode === mode);

  return (
    <div>
      {/* Header + Tabs + "+" button */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
          flexWrap: "wrap",
          marginBottom: "1.25rem",
        }}
      >
        <div className="filter-tabs">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className="filter-tab"
              data-active={mode === m.id}
              onClick={() => {
                setMode(m.id);
                setMsg(null);
                setLastCommitment(null);
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-dark btn-sm"
          onClick={() => setShowCreate((v) => !v)}
          aria-label="Create room"
        >
          {showCreate ? "× Close" : "+ New"}
        </button>
      </div>

      {msg ? (
        <div className="flash flash-ok" style={{ marginBottom: "1rem", fontSize: "0.84rem" }}>
          <div>{msg}</div>
          {lastCommitment ? (
            <div className="mono" style={{ fontSize: "0.74rem", marginTop: "0.3rem", wordBreak: "break-all" }}>
              Commitment receipt: {lastCommitment}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Create form */}
      {showCreate ? (
        <form
          onSubmit={(e) => void createListing(e)}
          className="dash-panel"
          style={{ marginBottom: "1.25rem" }}
        >
          <div className="dash-panel-head">
            <h3>New {MODES.find((m) => m.id === mode)?.fullTitle}</h3>
            {mode === "sealed_auction" ? (
              <div style={{ display: "flex", gap: "0.35rem" }}>
                <button
                  type="button"
                  className={`btn btn-sm ${assetType === "nft" ? "btn-dark" : "btn-ghost"}`}
                  onClick={() => setAssetType("nft")}
                >
                  On-Chain NFT
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${assetType === "asset" ? "btn-dark" : "btn-ghost"}`}
                  onClick={() => setAssetType("asset")}
                >
                  Private Asset
                </button>
              </div>
            ) : null}
          </div>

          <div className="dash-panel-body" style={{ display: "flex", flexDirection: "column", gap: "0.8rem" }}>
            {mode === "sealed_auction" && assetType === "nft" ? (
              <div
                style={{
                  padding: "0.85rem",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.65rem",
                }}
              >
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "150px 1fr 120px auto", gap: "0.55rem", alignItems: "end" }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>Blockchain</span>
                    <select className="field-input" value={nftChain} onChange={(e) => setNftChain(e.target.value)}>
                      <option value="arc-testnet">Arc Testnet</option>
                      <option value="ethereum">Ethereum</option>
                      <option value="base">Base</option>
                      <option value="arbitrum">Arbitrum</option>
                      <option value="polygon">Polygon</option>
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>ERC-721 Contract Address</span>
                    <input
                      className="field-input mono"
                      placeholder="0x…"
                      value={nftContract}
                      onChange={(e) => setNftContract(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>Token ID</span>
                    <input
                      className="field-input mono"
                      placeholder="e.g. 42"
                      value={nftTokenId}
                      onChange={(e) => setNftTokenId(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ height: 38 }}
                    disabled={verifyingNft || !nftContract.trim() || !nftTokenId.trim()}
                    onClick={() => void verifyNft()}
                  >
                    {verifyingNft ? "Checking…" : "Verify NFT"}
                  </button>
                </div>
                {nftPreview ? (
                  <div style={{ fontSize: "0.78rem", color: "var(--ink-secondary)", display: "flex", gap: "1rem", flexWrap: "wrap" }}>
                    <span>Collection: <strong>{nftPreview.collection_name || "ERC-721"}</strong></span>
                    {nftPreview.owner ? (
                      <span className="mono">Owner: {nftPreview.owner.slice(0, 8)}…{nftPreview.owner.slice(-6)}</span>
                    ) : null}
                    <span>Media sealed until settlement</span>
                  </div>
                ) : null}
              </div>
            ) : null}

            <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
              <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>
                {mode === "sealed_chat"
                  ? "Deal Room / Channel Name"
                  : mode === "sealed_match"
                    ? "Dark Pool Desk Name"
                    : mode === "sealed_quorum"
                      ? "Governance Proposal / Dispute Title"
                      : mode === "sealed_data_exchange"
                        ? "Dataset / Alpha Signal Name"
                        : "Auction Title"}
              </span>
              <input
                className="field-input"
                placeholder={
                  mode === "sealed_chat"
                    ? "e.g. Series A Term Sheet Room"
                    : mode === "sealed_match"
                      ? "e.g. WETH/USDC OTC Block Desk"
                      : mode === "sealed_quorum"
                        ? "e.g. Treasury Allocation Vote #12"
                        : mode === "sealed_data_exchange"
                          ? "e.g. Q4 Orderflow Snapshot"
                          : "e.g. Sealed Pudgy Penguin #4210"
                }
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required={!(mode === "sealed_auction" && assetType === "nft")}
              />
            </label>

            {mode === "sealed_auction" ? (
              <>
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.6rem" }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>Clearing Rule</span>
                    <select
                      className="field-input"
                      value={clearingRule}
                      onChange={(e) => setClearingRule(e.target.value as ClearingRule)}
                    >
                      <option value="vickrey_second_price">Vickrey (2nd-Price Sealed)</option>
                      <option value="highest_bid">First-Price Sealed Bid</option>
                      <option value="lowest_ask">Reverse RFP (Lowest Ask)</option>
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>Reserve Floor (USDC)</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      className="field-input"
                      placeholder="1.00"
                      value={minPriceUsd}
                      onChange={(e) => setMinPriceUsd(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>Settlement Date & Time</span>
                    <input
                      type="datetime-local"
                      className="field-input"
                      value={settleAtLocal}
                      onChange={(e) => setSettleAtLocal(e.target.value)}
                    />
                  </label>
                </div>
                <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                  <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>Public Description</span>
                  <textarea
                    className="field-input"
                    rows={2}
                    placeholder="What is being auctioned (visible to bidders)"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                  <span className="field-label" style={{ fontSize: "0.72rem", fontWeight: 600 }}>Settlement Conditions & Delivery Terms</span>
                  <input
                    className="field-input"
                    placeholder="e.g. Escrow settles in USDC on Arc; NFT transfers on clearing"
                    value={conditions}
                    onChange={(e) => setConditions(e.target.value)}
                  />
                </label>
                {assetType === "asset" ? (
                  <label className="btn btn-ghost btn-sm" style={{ cursor: "pointer", width: "fit-content" }}>
                    {imageUrl ? "Asset uploaded (kept sealed server-side)" : "Upload private asset"}
                    <input type="file" accept="image/*" onChange={onFileChange} style={{ display: "none" }} />
                  </label>
                ) : null}
              </>
            ) : null}

            {mode === "sealed_chat" ? (
              <>
                <input
                  className="field-input mono"
                  placeholder="Invite wallet address or email (optional — send DM or start group)"
                  value={initialInvitee}
                  onChange={(e) => setInitialInvitee(e.target.value)}
                />
                <input
                  className="field-input"
                  placeholder="Purpose / Topic (optional)"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </>
            ) : null}

            {mode === "sealed_match" ? (
              <>
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
                  <input
                    className="field-input mono"
                    placeholder="Trading Pair (e.g. ETH / USDC)"
                    value={pair}
                    onChange={(e) => setPair(e.target.value)}
                  />
                  <input
                    type="number"
                    min="1"
                    className="field-input"
                    placeholder="Min block qty"
                    value={minBlockQty}
                    onChange={(e) => setMinBlockQty(e.target.value)}
                  />
                </div>
                <input
                  className="field-input"
                  placeholder="Desk notes / settlement instructions"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </>
            ) : null}

            {mode === "sealed_quorum" ? (
              <>
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "160px 1fr", gap: "0.6rem" }}>
                  <input
                    type="number"
                    min="1"
                    className="field-input"
                    placeholder="Quorum threshold"
                    value={quorumThreshold}
                    onChange={(e) => setQuorumThreshold(e.target.value)}
                  />
                  <input
                    className="field-input"
                    placeholder="Ballot choices (comma-separated)"
                    value={quorumOptions}
                    onChange={(e) => setQuorumOptions(e.target.value)}
                  />
                </div>
                <textarea
                  className="field-input"
                  rows={2}
                  placeholder="Proposal details (public)"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </>
            ) : null}

            {mode === "sealed_data_exchange" ? (
              <>
                <input
                  className="field-input mono"
                  placeholder="Required schema keys (comma-separated, e.g. signal, confidence, timestamp)"
                  value={requiredKeysCsv}
                  onChange={(e) => setRequiredKeysCsv(e.target.value)}
                />
                <textarea
                  className="field-input"
                  rows={2}
                  placeholder="Dataset description & provenance (public)"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
                <input
                  className="field-input"
                  placeholder="Delivery & licensing terms"
                  value={conditions}
                  onChange={(e) => setConditions(e.target.value)}
                />
                <div className="field">
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      fontSize: "0.78rem",
                      color: "#3f3f46",
                      cursor: "pointer",
                    }}
                  >
                    <span className="btn btn-ghost btn-sm">Attach Dataset File (JSON / CSV / TXT / PDF / DOCX / PNG)</span>
                    <input
                      type="file"
                      accept=".json,.csv,.txt,.md,.pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                      style={{ display: "none" }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await loadVaultFile(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <span style={{ display: "block", fontSize: "0.72rem", color: "#71717a", marginTop: "0.3rem" }}>
                    The file is sealed to the Phala TEE when the seller submits. It is never uploaded in plaintext.
                  </span>
                </div>
              </>
            ) : null}

            <div>
              <button type="submit" className="btn btn-dark btn-sm" disabled={busy}>
                {busy
                  ? "Creating & auto-funding on Arc…"
                  : `Create & Auto-Fund ($${MODES.find((m) => m.id === mode)?.priceDisplay ?? "0.50"} USDC)`}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {/* Dedicated Invite-Only Chat Interface when a chat room is open */}
      {mode === "sealed_chat" && activeChatId && visible.some((r) => r.id === activeChatId) ? (
        (() => {
          const chatRoom = visible.find((r) => r.id === activeChatId)!;
          const isSettled = chatRoom.status === "evaluated" || chatRoom.status === "settled";
          const members = chatRoom.config?.members || [];
          const isCreator =
            !chatRoom.config?.creator ||
            chatRoom.config.creator.toLowerCase() === actorId.trim().toLowerCase();

          return (
            <div className="dash-panel" style={{ display: "flex", flexDirection: "column", minHeight: 460 }}>
              <div className="dash-panel-head" style={{ flexWrap: "wrap", gap: "0.6rem" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setActiveChatId(null)}
                  >
                    ← Chats
                  </button>
                  <div>
                    <h3 style={{ margin: 0 }}>{chatRoom.title}</h3>
                    <span className="muted mono" style={{ fontSize: "0.72rem" }}>
                      Invite-Only · {members.length} {members.length === 1 ? "member" : "members"} · {chatRoom.entries.length} sealed msgs
                    </span>
                  </div>
                </div>
                <div style={{ display: "flex", gap: "0.45rem", alignItems: "center", flexWrap: "wrap" }}>
                  <span
                    className={`status-badge mono ${
                      chatRoom.payment_status === "settled" || chatRoom.payment_status === "funded"
                        ? "status-badge--ok"
                        : "status-badge--wait"
                    }`}
                  >
                    {chatRoom.payment_status} · ${chatRoom.price_usdc_display}
                  </span>
                  {!isSettled && chatRoom.payment_status === "unpaid" && chatRoom.price_usdc > 0 ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => void fundRoomWithCircle(chatRoom)}
                    >
                      Fund Escrow (${chatRoom.price_usdc_display})
                    </button>
                  ) : null}
                  {!isSettled ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={
                        busy ||
                        chatRoom.entries.length === 0 ||
                        (chatRoom.price_usdc > 0 && chatRoom.payment_status === "unpaid")
                      }
                      onClick={() => void evaluateRoom(chatRoom.id, "Transcript Merkle root checkpointed in Phala TEE & Morse.")}
                    >
                      Checkpoint Root
                    </button>
                  ) : (
                    <span className="status-badge status-badge--ok">Checkpointed</span>
                  )}
                </div>
              </div>

              {/* Members + Creator Invite Bar */}
              <div
                style={{
                  padding: "0.75rem 1.25rem",
                  borderBottom: "1px solid var(--border)",
                  background: "var(--surface-subtle)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.75rem",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", alignItems: "center" }}>
                  <span className="muted" style={{ fontSize: "0.74rem" }}>Members:</span>
                  {members.map((m) => {
                    const isHostMember =
                      Boolean(chatRoom.config?.creator) &&
                      m.toLowerCase() === chatRoom.config!.creator!.toLowerCase();
                    return (
                      <span
                        key={m}
                        className="status-badge mono"
                        style={{ fontSize: "0.68rem", display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
                      >
                        {m.length > 16 ? `${m.slice(0, 6)}…${m.slice(-4)}` : m}
                        {isHostMember ? " (Host)" : ""}
                        {isCreator && !isSettled && !isHostMember ? (
                          <button
                            type="button"
                            onClick={() => void revokeMember(chatRoom.id, m)}
                            disabled={busy}
                            title="Revoke member access"
                            style={{
                              border: "none",
                              background: "transparent",
                              cursor: "pointer",
                              padding: 0,
                              color: "inherit",
                              fontWeight: 700,
                              lineHeight: 1,
                            }}
                          >
                            ×
                          </button>
                        ) : null}
                      </span>
                    );
                  })}
                </div>
                {isCreator && !isSettled ? (
                  <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                    <input
                      className="field-input mono"
                      style={{ width: 220, padding: "0.35rem 0.6rem", fontSize: "0.78rem" }}
                      placeholder="Invite wallet (0x…) or email"
                      value={inviteInput}
                      onChange={(e) => setInviteInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-dark btn-sm"
                      disabled={busy || !inviteInput.trim()}
                      onClick={() => void inviteMember(chatRoom.id)}
                    >
                      + Invite
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Sealed Message Feed */}
              <div
                style={{
                  flex: 1,
                  padding: "1.1rem 1.25rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.65rem",
                  maxHeight: 360,
                  overflowY: "auto",
                }}
              >
                {chatRoom.entries.length === 0 ? (
                  <div className="muted" style={{ textAlign: "center", margin: "auto", fontSize: "0.84rem" }}>
                    End-to-end encrypted chat ready. Invite a wallet or send your first sealed message below.
                  </div>
                ) : (
                  chatRoom.entries.map((entry) => {
                    const isMe = entry.agent_id.toLowerCase() === actorId.trim().toLowerCase();
                    const preview = localChatPreview[entry.payload_hash];
                    return (
                      <div
                        key={entry.id}
                        style={{
                          alignSelf: isMe ? "flex-end" : "flex-start",
                          maxWidth: "78%",
                          padding: "0.65rem 0.85rem",
                          borderRadius: 10,
                          border: "1px solid var(--border)",
                          background: isMe ? "var(--surface-subtle)" : "var(--surface)",
                        }}
                      >
                        <div className="mono muted" style={{ fontSize: "0.68rem", marginBottom: "0.2rem" }}>
                          {entry.agent_id.length > 18
                            ? `${entry.agent_id.slice(0, 6)}…${entry.agent_id.slice(-4)}`
                            : entry.agent_id}
                        </div>
                        <div style={{ fontSize: "0.86rem" }}>
                          {preview ? preview : <span className="mono muted">[Sealed in Phala TEE]</span>}
                        </div>
                        <div className="mono muted" style={{ fontSize: "0.64rem", marginTop: "0.25rem" }}>
                          sha256:{entry.payload_hash.slice(0, 14)}…
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Message Composer */}
              {!isSettled ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendSealedChat(chatRoom.id);
                  }}
                  style={{
                    padding: "0.85rem 1.25rem",
                    borderTop: "1px solid var(--border)",
                    display: "flex",
                    gap: "0.5rem",
                  }}
                >
                  <input
                    className="field-input"
                    style={{ flex: 1 }}
                    placeholder="Type a private message (encrypted in browser to Phala TEE)…"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="btn btn-dark btn-sm"
                    disabled={busy || !chatText.trim()}
                  >
                    Send Sealed
                  </button>
                </form>
              ) : null}
            </div>
          );
        })()
      ) : visible.length === 0 ? (
        <div
          className="dash-panel"
          style={{
            padding: "3rem 1.5rem",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "0.75rem",
          }}
        >
          <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
            No active {MODES.find((m) => m.id === mode)?.label.toLowerCase()} yet.
          </p>
          <button type="button" className="btn btn-dark btn-sm" onClick={() => setShowCreate(true)}>
            + New {MODES.find((m) => m.id === mode)?.label}
          </button>
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 300px), 1fr))",
            gap: "1.25rem",
          }}
        >
          {visible.map((r) => {
            const isSettled = r.status === "evaluated" || r.status === "settled";
            const countdown = formatCountdown(r.config?.settleAt, nowMs);
            const modeMeta = MODES.find((m) => m.id === r.mode);

            const ctaLabel =
              r.mode === "sealed_chat"
                ? "Open Deal Room →"
                : isSettled
                  ? "View Proof & Outcome →"
                  : r.mode === "sealed_auction"
                    ? countdown.locked
                      ? "Place Sealed Bid →"
                      : "Settle in TEE →"
                    : r.mode === "sealed_match"
                      ? "Open Order Desk →"
                      : r.mode === "sealed_quorum"
                        ? "Cast Sealed Ballot →"
                        : "Open Data Vault →";

            return (
              <article
                key={r.id}
                onClick={() => {
                  if (r.mode === "sealed_chat") setActiveChatId(r.id);
                  else setSelectedRoomId(r.id);
                }}
                style={{
                  cursor: "pointer",
                  borderRadius: 16,
                  overflow: "hidden",
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  transition: "transform 160ms ease, box-shadow 160ms ease",
                  boxShadow: "0 2px 10px rgba(15, 23, 42, 0.04)",
                }}
              >
                {/* Pro Dark Visual Header */}
                <div
                  style={{
                    position: "relative",
                    height: r.mode === "sealed_auction" ? 156 : 88,
                    background:
                      "linear-gradient(135deg, #0b0f19 0%, #161e2e 55%, #0f172a 100%)",
                    overflow: "hidden",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    padding: "0.95rem 1.1rem",
                    color: "#f8fafc",
                  }}
                >
                  {r.mode === "sealed_auction" && isSettled && r.config?.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={r.config.imageUrl}
                      alt={r.title}
                      style={{
                        position: "absolute",
                        inset: 0,
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                        opacity: 0.45,
                      }}
                    />
                  ) : null}

                  <div
                    style={{
                      position: "relative",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                    }}
                  >
                    <span
                      className="mono"
                      style={{
                        fontSize: "0.66rem",
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        padding: "0.22rem 0.55rem",
                        borderRadius: 999,
                        background: "rgba(255,255,255,0.12)",
                        color: "#e2e8f0",
                        backdropFilter: "blur(6px)",
                      }}
                    >
                      {r.config?.assetType === "nft"
                        ? `ERC-721 · ${r.config.nftChain || "Arc"}`
                        : r.config?.pair || modeMeta?.label || r.mode}
                    </span>

                    <span
                      className="mono"
                      style={{
                        fontSize: "0.66rem",
                        letterSpacing: "0.04em",
                        padding: "0.22rem 0.55rem",
                        borderRadius: 999,
                        background: isSettled
                          ? "rgba(34, 197, 94, 0.2)"
                          : "rgba(255, 255, 255, 0.12)",
                        color: isSettled ? "#86efac" : "#f8fafc",
                        border: isSettled
                          ? "1px solid rgba(34, 197, 94, 0.35)"
                          : "1px solid rgba(255,255,255,0.16)",
                      }}
                    >
                      {isSettled ? "Attested" : r.mode === "sealed_auction" ? countdown.text : "Live"}
                    </span>
                  </div>

                  {r.mode === "sealed_auction" ? (
                    <div style={{ position: "relative" }}>
                      <div
                        className="mono"
                        style={{
                          fontSize: "0.65rem",
                          letterSpacing: "0.14em",
                          textTransform: "uppercase",
                          color: "rgba(226, 232, 240, 0.72)",
                        }}
                      >
                        {isSettled ? "Intel TDX Verified Settlement" : "Sealed Inside Intel TDX"}
                      </div>
                      <div
                        className="mono"
                        style={{ fontSize: "0.78rem", color: "#ffffff", marginTop: "0.2rem" }}
                      >
                        {RULE_LABELS[r.config?.clearingRule || "vickrey_second_price"] || "Vickrey Sealed"}
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Clean Card Content */}
                <div
                  style={{
                    padding: "1.2rem 1.25rem 1.25rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.85rem",
                    flex: 1,
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: "0.5rem",
                      }}
                    >
                      <h3
                        className="font-display"
                        style={{
                          margin: 0,
                          fontSize: "1.12rem",
                          fontWeight: 700,
                          lineHeight: 1.25,
                        }}
                      >
                        {r.title}
                      </h3>
                      <span
                        className={`status-badge mono ${
                          r.payment_status === "settled" || r.payment_status === "funded"
                            ? "status-badge--ok"
                            : "status-badge--wait"
                        }`}
                        style={{ fontSize: "0.66rem", flexShrink: 0 }}
                      >
                        {r.payment_status}
                      </span>
                    </div>

                    {r.config?.description ? (
                      <p
                        className="muted"
                        style={{
                          margin: "0.45rem 0 0",
                          fontSize: "0.83rem",
                          lineHeight: 1.5,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {r.config.description}
                      </p>
                    ) : (
                      <p className="muted" style={{ margin: "0.45rem 0 0", fontSize: "0.82rem" }}>
                        End-to-end sealed room running on Phala Intel TDX &amp; Arc USDC escrow.
                      </p>
                    )}
                  </div>

                  <div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "0.75rem",
                        padding: "0.75rem 0",
                        borderTop: "1px solid var(--border)",
                        borderBottom: "1px solid var(--border)",
                        marginBottom: "0.95rem",
                      }}
                    >
                      <div>
                        <div
                          className="muted"
                          style={{
                            fontSize: "0.64rem",
                            textTransform: "uppercase",
                            letterSpacing: "0.06em",
                          }}
                        >
                          {r.mode === "sealed_auction" && r.config?.minPriceUsdc
                            ? "Reserve Floor"
                            : "Arc Escrow"}
                        </div>
                        <div className="mono" style={{ fontSize: "0.92rem", fontWeight: 700, marginTop: "0.18rem" }}>
                          $
                          {r.mode === "sealed_auction" && r.config?.minPriceUsdc
                            ? (r.config.minPriceUsdc / 1_000_000).toFixed(2)
                            : r.price_usdc_display}{" "}
                          <span className="muted" style={{ fontSize: "0.72rem", fontWeight: 400 }}>
                            USDC
                          </span>
                        </div>
                      </div>

                      <div style={{ textAlign: "right" }}>
                        <div
                          className="muted"
                          style={{
                            fontSize: "0.64rem",
                            textTransform: "uppercase",
                            letterSpacing: "0.06em",
                          }}
                        >
                          {r.mode === "sealed_chat"
                            ? "Members"
                            : r.mode === "sealed_quorum"
                              ? "Sealed Ballots"
                              : r.mode === "sealed_match"
                                ? "Sealed Orders"
                                : r.mode === "sealed_data_exchange"
                                  ? "Commitments"
                                  : "Sealed Bids"}
                        </div>
                        <div className="mono" style={{ fontSize: "0.92rem", fontWeight: 700, marginTop: "0.18rem" }}>
                          {r.mode === "sealed_chat"
                            ? `${r.config?.members?.length ?? 1} invited`
                            : r.entries.length}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`btn btn-sm ${isSettled ? "btn-ghost" : "btn-dark"}`}
                      style={{ width: "100%", justifyContent: "center" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (r.mode === "sealed_chat") setActiveChatId(r.id);
                        else setSelectedRoomId(r.id);
                      }}
                    >
                      {ctaLabel}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Pro Room Workspace Modal */}
      {selectedRoomId && rooms.some((x) => x.id === selectedRoomId)
        ? (() => {
            const r = rooms.find((x) => x.id === selectedRoomId)!;
            const isSettled = r.status === "evaluated" || r.status === "settled";
            const proofOpen = openProofId === r.id;
            const countdown = formatCountdown(r.config?.settleAt, nowMs);
            const voteChoices = r.config?.options?.length
              ? r.config.options
              : ["Approve", "Reject", "Abstain"];

            return (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={r.title}
                onClick={() => setSelectedRoomId(null)}
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 60,
                  background: "rgba(10, 12, 18, 0.6)",
                  backdropFilter: "blur(4px)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "1.25rem",
                }}
              >
                <div
                  className="dash-panel"
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    maxWidth: 660,
                    width: "100%",
                    maxHeight: "90vh",
                    overflowY: "auto",
                    borderRadius: 16,
                    background: "var(--surface)",
                  }}
                >
                  <div className="dash-panel-head" style={{ padding: "1.1rem 1.35rem" }}>
                    <div>
                      <div style={{ display: "flex", gap: "0.45rem", alignItems: "center", marginBottom: "0.3rem" }}>
                        <span className="status-badge">
                          {MODES.find((m) => m.id === r.mode)?.fullTitle ?? r.mode}
                        </span>
                        <span
                          className={`status-badge mono ${
                            r.payment_status === "settled" || r.payment_status === "funded"
                              ? "status-badge--ok"
                              : "status-badge--wait"
                          }`}
                        >
                          {r.payment_status} · ${r.price_usdc_display} USDC
                        </span>
                      </div>
                      <h2 style={{ margin: 0, fontSize: "1.25rem" }}>{r.title}</h2>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSelectedRoomId(null)}
                    >
                      Close
                    </button>
                  </div>

                  <div className="dash-panel-body" style={{ padding: "1.25rem 1.35rem", display: "grid", gap: "1rem" }}>
                    {r.config?.description ? (
                      <p style={{ margin: 0, fontSize: "0.88rem", lineHeight: 1.55, color: "var(--ink-secondary)" }}>
                        {r.config.description}
                      </p>
                    ) : null}

                    {r.config?.conditions ? (
                      <div style={{ fontSize: "0.8rem", color: "var(--ink-secondary)" }}>
                        <strong>Terms:</strong> {r.config.conditions}
                      </div>
                    ) : null}

                    {r.config?.nftContract ? (
                      <div className="mono muted" style={{ fontSize: "0.74rem" }}>
                        ERC-721 Contract: {r.config.nftContract} · Token #{r.config.nftTokenId} ({r.config.nftChain})
                      </div>
                    ) : null}

                    {!isSettled && r.payment_status === "unpaid" && r.price_usdc > 0 ? (
                      <div
                        style={{
                          padding: "0.85rem 1rem",
                          borderRadius: 10,
                          border: "1px solid var(--border)",
                          background: "var(--surface-subtle)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "0.75rem",
                          flexWrap: "wrap",
                        }}
                      >
                        <span style={{ fontSize: "0.82rem" }}>
                          Escrow not yet funded on Arc Testnet.
                        </span>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          onClick={() => void fundRoomWithCircle(r)}
                        >
                          Fund Escrow (${r.price_usdc_display} USDC)
                        </button>
                      </div>
                    ) : null}

                    {/* Interactive Workspace Controls */}
                    {!isSettled && r.mode === "sealed_auction" ? (
                      <div
                        style={{
                          padding: "1rem",
                          borderRadius: 12,
                          border: "1px solid var(--border)",
                          background: "var(--surface-subtle)",
                          display: "grid",
                          gap: "0.75rem",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <strong style={{ fontSize: "0.86rem" }}>Submit Sealed Bid</strong>
                          <span className="mono muted" style={{ fontSize: "0.74rem" }}>
                            {countdown.locked ? `Closes in ${countdown.text}` : "Bidding closed · Ready to settle"}
                          </span>
                        </div>
                        {countdown.locked ? (
                          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 140px auto", gap: "0.55rem" }}>
                            <input
                              className="field-input mono"
                              placeholder="Wallet / Agent ID"
                              value={actorId}
                              onChange={(e) => setActorId(e.target.value)}
                            />
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              className="field-input mono"
                              placeholder="Bid (USDC)"
                              value={bidAmountUsd}
                              onChange={(e) => setBidAmountUsd(e.target.value)}
                            />
                            <button
                              type="button"
                              className="btn btn-dark btn-sm"
                              disabled={busy}
                              onClick={() => void placeBid(r.id)}
                            >
                              Seal Bid
                            </button>
                          </div>
                        ) : null}
                        <div style={{ display: "flex", justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${countdown.locked ? "btn-ghost" : "btn-dark"}`}
                            disabled={busy || countdown.locked}
                            onClick={() => void evaluateRoom(r.id, "Settled in Phala TEE & receipt anchored.")}
                          >
                            {countdown.locked ? `Settlement Locked (${countdown.text})` : "Settle Auction in TEE"}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {!isSettled && r.mode === "sealed_match" ? (
                      <div
                        style={{
                          padding: "1rem",
                          borderRadius: 12,
                          border: "1px solid var(--border)",
                          background: "var(--surface-subtle)",
                          display: "grid",
                          gap: "0.75rem",
                        }}
                      >
                        <strong style={{ fontSize: "0.86rem" }}>Confidential Block Order Ticket</strong>
                        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 95px 120px 85px", gap: "0.5rem" }}>
                          <input
                            className="field-input mono"
                            placeholder="Desk / Wallet ID"
                            value={actorId}
                            onChange={(e) => setActorId(e.target.value)}
                          />
                          <select
                            className="field-input"
                            value={orderSide}
                            onChange={(e) => setOrderSide(e.target.value as "buy" | "sell")}
                          >
                            <option value="buy">BUY</option>
                            <option value="sell">SELL</option>
                          </select>
                          <input
                            type="number"
                            step="0.01"
                            className="field-input mono"
                            placeholder="Limit USDC"
                            value={orderLimitUsd}
                            onChange={(e) => setOrderLimitUsd(e.target.value)}
                          />
                          <input
                            type="number"
                            min="1"
                            className="field-input mono"
                            placeholder="Qty"
                            value={orderQty}
                            onChange={(e) => setOrderQty(e.target.value)}
                          />
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <button
                            type="button"
                            className="btn btn-dark btn-sm"
                            disabled={busy}
                            onClick={() => void submitDarkPoolOrder(r.id)}
                          >
                            Seal Block Order
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busy || r.entries.length < 2}
                            onClick={() => void evaluateRoom(r.id, "Dark pool midpoint match executed in Phala TEE.")}
                          >
                            Run Midpoint Match ({r.entries.length} orders)
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {!isSettled && r.mode === "sealed_quorum" ? (
                      <div
                        style={{
                          padding: "1rem",
                          borderRadius: 12,
                          border: "1px solid var(--border)",
                          background: "var(--surface-subtle)",
                          display: "grid",
                          gap: "0.75rem",
                        }}
                      >
                        <strong style={{ fontSize: "0.86rem" }}>Cast Shielded Ballot</strong>
                        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 180px", gap: "0.55rem" }}>
                          <input
                            className="field-input mono"
                            placeholder="Voter / Signer ID"
                            value={actorId}
                            onChange={(e) => setActorId(e.target.value)}
                          />
                          <select
                            className="field-input"
                            value={voteChoice}
                            onChange={(e) => setVoteChoice(e.target.value)}
                          >
                            {voteChoices.map((c) => (
                              <option key={c} value={c}>{c}</option>
                            ))}
                          </select>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <button
                            type="button"
                            className="btn btn-dark btn-sm"
                            disabled={busy}
                            onClick={() => void castSealedVote(r.id)}
                          >
                            Seal Ballot
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busy || r.entries.length === 0}
                            onClick={() => void evaluateRoom(r.id, "Quorum tallied inside Phala TEE.")}
                          >
                            Tally Quorum ({r.entries.length} ballots)
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {!isSettled && r.mode === "sealed_data_exchange" ? (
                      <div
                        style={{
                          padding: "1rem",
                          borderRadius: 12,
                          border: "1px solid var(--border)",
                          background: "var(--surface-subtle)",
                          display: "grid",
                          gap: "0.75rem",
                        }}
                      >
                        <strong style={{ fontSize: "0.86rem" }}>Atomic Fair-Exchange Submission</strong>
                        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 160px", gap: "0.55rem" }}>
                          <input
                            className="field-input mono"
                            placeholder="Party / Wallet ID"
                            value={actorId}
                            onChange={(e) => setActorId(e.target.value)}
                          />
                          <select
                            className="field-input"
                            value={vaultRole}
                            onChange={(e) => setVaultRole(e.target.value as "seller" | "buyer")}
                          >
                            <option value="seller">Seller (Dataset)</option>
                            <option value="buyer">Buyer (Schema)</option>
                          </select>
                        </div>
                        {vaultRole === "seller" ? (
                          <div style={{ display: "grid", gap: "0.45rem" }}>
                            <label
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.5rem",
                                fontSize: "0.78rem",
                                color: "#3f3f46",
                                cursor: "pointer",
                              }}
                            >
                              <span className="btn btn-ghost btn-sm">Upload Dataset File (JSON / CSV / TXT / PDF / DOCX / PNG)</span>
                              <input
                                type="file"
                                accept=".json,.csv,.txt,.md,.pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                                style={{ display: "none" }}
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (f) await loadVaultFile(f);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            <textarea
                              className="field-input mono"
                              rows={3}
                              placeholder='{"signal": "LONG_ETH", "confidence": 0.92}'
                              value={vaultJson}
                              onChange={(e) => setVaultJson(e.target.value)}
                            />
                          </div>
                        ) : null}
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <button
                            type="button"
                            className="btn btn-dark btn-sm"
                            disabled={busy}
                            onClick={() => void submitDataVaultEntry(r)}
                          >
                            {vaultRole === "seller" ? "Seal Dataset" : "Seal Buyer Criteria"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busy || r.entries.length < 2}
                            onClick={() => void evaluateRoom(r.id, "Fair-exchange schema verified in Phala TEE.")}
                          >
                            Verify &amp; Release
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Attested Outcome & Proof Section */}
                    {(isSettled || r.morse_url || r.attestation) ? (
                      <div
                        style={{
                          padding: "1rem",
                          borderRadius: 12,
                          border: "1px solid var(--border)",
                          background: "var(--surface-subtle)",
                          display: "grid",
                          gap: "0.65rem",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                          <strong style={{ fontSize: "0.86rem" }}>Attested TEE Outcome</strong>
                          <div style={{ display: "flex", gap: "0.65rem", alignItems: "center" }}>
                            {r.morse_url ? (
                              <a href={r.morse_url} target="_blank" rel="noreferrer" className="mono" style={{ textDecoration: "underline", fontSize: "0.76rem" }}>
                                Morse Receipt ↗
                              </a>
                            ) : null}
                            {r.attestation ? (
                              <button
                                type="button"
                                className="btn-link"
                                style={{ fontSize: "0.76rem" }}
                                onClick={() => setOpenProofId(proofOpen ? null : r.id)}
                              >
                                {proofOpen ? "Hide TDX Proof" : "Inspect TDX Proof"}
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {r.result ? (
                          <pre
                            className="mono"
                            style={{
                              margin: 0,
                              padding: "0.65rem",
                              borderRadius: 8,
                              background: "var(--surface)",
                              border: "1px solid var(--border)",
                              fontSize: "0.74rem",
                              overflow: "auto",
                            }}
                          >
                            {JSON.stringify(r.result, null, 2)}
                          </pre>
                        ) : null}

                        {proofOpen && r.attestation ? (
                          <pre
                            className="mono"
                            style={{
                              margin: 0,
                              padding: "0.65rem",
                              borderRadius: 8,
                              background: "var(--surface)",
                              border: "1px solid var(--border)",
                              fontSize: "0.72rem",
                              overflow: "auto",
                              maxHeight: 240,
                            }}
                          >
                            {JSON.stringify(r.attestation, null, 2)}
                          </pre>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })()
        : null}
    </div>
  );
}

export default function RoomsPage() {
  return (
    <Suspense fallback={<div className="muted">Loading…</div>}>
      <RoomsInner />
    </Suspense>
  );
}
