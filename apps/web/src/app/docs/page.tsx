"use client";

import Link from "next/link";
import { useState } from "react";
import { SiteHeader } from "../../components/SiteHeader";

type TopicId =
  | "overview"
  | "architecture"
  | "sealing"
  | "wallets"
  | "agents"
  | "sdk"
  | "api"
  | "verify";

interface TopicDef {
  id: TopicId;
  num: string;
  section: string;
  title: string;
  subtitle: string;
  headings: string[];
}

const TOPICS: TopicDef[] = [
  {
    id: "overview",
    num: "01",
    section: "Get Started",
    title: "Overview & Trust Model",
    subtitle: "What SealedRun is and how zero-trust confidential compute works.",
    headings: ["Confidential Compute", "Zero-Trust Guarantees", "Core Stack"],
  },
  {
    id: "architecture",
    num: "02",
    section: "Core Architecture",
    title: "System Architecture",
    subtitle: "Trust boundaries and end-to-end autonomous settlement diagrams.",
    headings: ["Trust Boundaries", "End-to-End Settlement Flow"],
  },
  {
    id: "sealing",
    num: "03",
    section: "Core Architecture",
    title: "Client-Side Sealing",
    subtitle: "RSA-OAEP-256 + AES-256-GCM hybrid encryption in the browser.",
    headings: ["sealed:v1 Envelope", "Fail-Closed Enclave Policy"],
  },
  {
    id: "wallets",
    num: "04",
    section: "Core Architecture",
    title: "Circle Wallets & Arc Escrow",
    subtitle: "Per-user autonomous Circle Agent Wallets and live Arc Testnet contracts.",
    headings: ["Autonomous Agent Wallets", "Live Arc Testnet Contracts"],
  },
  {
    id: "agents",
    num: "05",
    section: "Agents & Developers",
    title: "Enterprise Agent Store",
    subtitle: "All 8 confidential single-run agents and A2A room protocols.",
    headings: ["Single-Run Agents", "A2A Confidential Rooms"],
  },
  {
    id: "sdk",
    num: "06",
    section: "Agents & Developers",
    title: "TypeScript SDK",
    subtitle: "Install @sealedrun/sdk to run confidential tasks and Vickrey auctions.",
    headings: ["Confidential Agent Run", "Private ERC-721 Auction"],
  },
  {
    id: "api",
    num: "07",
    section: "Agents & Developers",
    title: "REST API Reference",
    subtitle: "Complete HTTP endpoint catalog for integrations and A2A agents.",
    headings: ["TEE & Wallet Endpoints", "Runs & Rooms Endpoints"],
  },
  {
    id: "verify",
    num: "08",
    section: "Verification",
    title: "TDX Verification & Morse",
    subtitle: "Hardware Intel TDX quote verification and immutable Sui receipts.",
    headings: ["4-Step Audit Checklist", "Interactive Verifier"],
  },
];

const SECTIONS = ["Get Started", "Core Architecture", "Agents & Developers", "Verification"];

function CopyCode({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      style={{
        borderRadius: 10,
        overflow: "hidden",
        border: "1px solid #2e2e32",
        background: "#1c1c1f",
        margin: "1.1rem 0",
      }}
    >
      <div
        style={{
          padding: "0.45rem 0.9rem",
          borderBottom: "1px solid #2e2e32",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          background: "#242426",
        }}
      >
        <span className="mono" style={{ fontSize: "0.72rem", color: "#d4d4d8" }}>
          {title}
        </span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
          className="mono"
          style={{
            fontSize: "0.7rem",
            color: copied ? "#ffffff" : "#d4d4d8",
            background: "#323236",
            border: "1px solid #3f3f46",
            borderRadius: 6,
            padding: "0.18rem 0.55rem",
            cursor: "pointer",
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre
        className="mono"
        style={{
          margin: 0,
          padding: "1rem 1.1rem",
          color: "#fafafa",
          fontSize: "0.77rem",
          lineHeight: 1.65,
          overflowX: "auto",
        }}
      >
        {code}
      </pre>
    </div>
  );
}

const SDK_CODE = `npm install @sealedrun/sdk

import { SealedRunClient, verifyReceipt } from "@sealedrun/sdk";

const client = new SealedRunClient({
  apiUrl: "http://localhost:4000",
  token: process.env.SEALEDRUN_TOKEN,
});

// 1. Launch & auto-fund a Confidential AI Analyst run
const run = await client.createRun({
  agentId: "chat_agent",
  task: JSON.stringify({
    systemPrompt: "Audit this contract for uncapped liability.",
    prompt: "List top 3 legal risks.",
    documentText: confidentialText,
    outputFormat: "markdown",
    model: "gpt-4o-mini",
  }),
});

// 2. Verify Intel TDX hardware quote offline
console.log("Verified:", verifyReceipt(run.attestation), "Morse:", run.morse_url);`;

const AUCTION_CODE = `// Create & auto-fund a Private ERC-721 Vickrey Auction
const room = await client.createNftAuction({
  contract: "0x...",
  tokenId: "42",
  chain: "arc-testnet",
  clearingRule: "vickrey_second_price",
  reserveUsdc: 25,
  settleAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  feeUsdc: 0.5,
});`;

const SEAL_CODE = `// Browser client-side sealing (apps/web/src/lib/seal.ts)
// 1. Generate ephemeral 256-bit AES-GCM key
// 2. Encrypt payload -> { iv, ct }
// 3. Wrap AES key with Phala TEE RSA-OAEP-256 pubkey -> ek
// 4. Send opaque string:
"sealed:v1:" + base64url(JSON.stringify({ v: 1, alg: "RSA-OAEP-256+A256GCM", ek, iv, ct }))`;

export default function DocsPage() {
  const [topicIdx, setTopicIdx] = useState(0);
  const [query, setQuery] = useState("");
  const current = TOPICS[topicIdx];
  const prevTopic = topicIdx > 0 ? TOPICS[topicIdx - 1] : null;
  const nextTopic = topicIdx < TOPICS.length - 1 ? TOPICS[topicIdx + 1] : null;

  const filteredTopics = query.trim()
    ? TOPICS.filter(
        (t) =>
          t.title.toLowerCase().includes(query.toLowerCase()) ||
          t.subtitle.toLowerCase().includes(query.toLowerCase()) ||
          t.section.toLowerCase().includes(query.toLowerCase()),
      )
    : TOPICS;

  function goTo(idx: number) {
    setTopicIdx(idx);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: "#ffffff", color: "#111113" }}>
      <SiteHeader />

      {/* Top Docs Sub-bar (Cursor Docs style) */}
      <div
        style={{
          borderBottom: "1px solid #e4e4e7",
          background: "#fafafa",
          padding: "0.65rem 1.5rem",
        }}
      >
        <div
          style={{
            maxWidth: 1320,
            margin: "0 auto",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.82rem" }}>
            <span style={{ fontWeight: 600, color: "#111113" }}>Docs</span>
            <span style={{ color: "#a1a1aa" }}>/</span>
            <span style={{ color: "#71717a" }}>{current.section}</span>
            <span style={{ color: "#a1a1aa" }}>/</span>
            <span style={{ color: "#111113", fontWeight: 500 }}>{current.title}</span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <label htmlFor="docs-topic-select" style={{ fontSize: "0.76rem", color: "#71717a", fontWeight: 500 }}>
              Topic:
            </label>
            <select
              id="docs-topic-select"
              className="select"
              value={current.id}
              onChange={(e) => {
                const idx = TOPICS.findIndex((t) => t.id === e.target.value);
                if (idx >= 0) goTo(idx);
              }}
              style={{
                width: "auto",
                minWidth: 240,
                padding: "0.35rem 0.65rem",
                fontSize: "0.8rem",
                background: "#ffffff",
                borderColor: "#d4d4d8",
              }}
            >
              {TOPICS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.num}. {t.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 3-Column Cursor Docs Shell */}
      <div className="docs-shell">
        {/* Left Sidebar */}
        <aside className="docs-sidebar">
          <div>
            <input
              type="search"
              placeholder="Filter topics..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{
                width: "100%",
                padding: "0.45rem 0.7rem",
                fontSize: "0.8rem",
                borderRadius: 7,
                border: "1px solid #e4e4e7",
                background: "#fafafa",
                color: "#111113",
                outline: "none",
              }}
            />
          </div>

          {SECTIONS.map((sec) => {
            const items = filteredTopics.filter((t) => t.section === sec);
            if (items.length === 0) return null;
            return (
              <div key={sec} style={{ display: "grid", gap: "0.25rem" }}>
                <div
                  style={{
                    fontSize: "0.7rem",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "#71717a",
                    padding: "0 0.55rem 0.25rem",
                  }}
                >
                  {sec}
                </div>
                {items.map((t) => {
                  const idx = TOPICS.findIndex((x) => x.id === t.id);
                  const active = idx === topicIdx;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => goTo(idx)}
                      style={{
                        textAlign: "left",
                        padding: "0.42rem 0.6rem",
                        borderRadius: 6,
                        border: "none",
                        background: active ? "#f4f4f5" : "transparent",
                        color: active ? "#111113" : "#52525b",
                        fontWeight: active ? 600 : 400,
                        fontSize: "0.83rem",
                        cursor: "pointer",
                        transition: "background 0.12s ease",
                      }}
                    >
                      {t.title}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </aside>

        {/* Center Main Content */}
        <main style={{ minWidth: 0, maxWidth: 780 }}>
          <header style={{ marginBottom: "1.75rem", paddingBottom: "1.25rem", borderBottom: "1px solid #e4e4e7" }}>
            <div style={{ fontSize: "0.75rem", fontWeight: 600, color: "#71717a", marginBottom: "0.45rem" }}>
              {current.section}
            </div>
            <h1 style={{ margin: 0, fontSize: "2rem", fontWeight: 700, letterSpacing: "-0.03em", color: "#111113" }}>
              {current.title}
            </h1>
            <p style={{ margin: "0.55rem 0 0", color: "#52525b", fontSize: "1rem", lineHeight: 1.6 }}>
              {current.subtitle}
            </p>
          </header>

          {/* Topic Body */}
          <div style={{ fontSize: "0.94rem", lineHeight: 1.75, color: "#27272a", minHeight: 360 }}>
            {current.id === "overview" ? (
              <section style={{ display: "grid", gap: "1.1rem" }}>
                <p style={{ margin: 0 }}>
                  <strong>SealedRun</strong> is an enterprise confidential compute and autonomous
                  agent-to-agent (A2A) settlement platform. Sensitive inputs — prompts, API keys,
                  auction bids, OTC dark-pool orders, governance ballots, and datasets — are encrypted
                  in the browser using <code>sealed:v1</code> and decrypted{" "}
                  <strong>exclusively inside an Intel TDX hardware enclave</strong> on Phala Cloud.
                </p>

                <div
                  style={{
                    padding: "1rem 1.15rem",
                    borderRadius: 8,
                    border: "1px solid #e4e4e7",
                    background: "#fafafa",
                  }}
                >
                  <strong style={{ display: "block", fontSize: "0.86rem", color: "#111113", marginBottom: "0.3rem" }}>
                    Zero-Trust Guarantee
                  </strong>
                  <span style={{ fontSize: "0.85rem", color: "#52525b" }}>
                    The SealedRun API host and SQLite database never receive plaintext payloads,
                    enclave private keys, or unencrypted user secrets. Every execution emits a
                    hardware Intel TDX quote and settles USDC autonomously on Arc Testnet.
                  </span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "0.85rem", marginTop: "0.25rem" }}>
                  {[
                    ["Intel TDX Enclave", "Hardware-isolated Phala Cloud CVM; fails closed if quote is unavailable."],
                    ["Circle Agent Wallets", "Per-user autonomous ARC-TESTNET wallet with zero manual signing popups."],
                    ["Arc Testnet Escrow", "USDC locked before execution and settled atomically upon TDX verification."],
                    ["Morse Receipts", "Immutable Sui Testnet attestation receipts with zero plaintext exposure."],
                  ].map(([title, desc]) => (
                    <div
                      key={title}
                      style={{
                        padding: "0.9rem 1rem",
                        border: "1px solid #e4e4e7",
                        borderRadius: 8,
                        background: "#ffffff",
                      }}
                    >
                      <strong style={{ display: "block", fontSize: "0.86rem", marginBottom: "0.25rem", color: "#111113" }}>
                        {title}
                      </strong>
                      <span style={{ fontSize: "0.8rem", color: "#52525b", lineHeight: 1.5 }}>{desc}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {current.id === "architecture" ? (
              <section style={{ display: "grid", gap: "1.25rem" }}>
                {/* Diagram 1: Cursor Ash (#242426) + Crisp White Write-Up */}
                <div style={{ background: "#242426", borderRadius: 10, padding: "1.25rem", border: "1px solid #323236" }}>
                  <div className="mono" style={{ fontSize: "0.7rem", color: "#d4d4d8", marginBottom: "0.75rem", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                    Figure 1 · Trust Boundaries &amp; Confidential Enclave Flow
                  </div>
                  <svg viewBox="0 0 820 270" width="100%" style={{ display: "block" }}>
                    <defs>
                      <marker id="ash-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffffff" />
                      </marker>
                    </defs>

                    <rect x="14" y="16" width="215" height="238" rx="8" fill="#2c2c30" stroke="#52525b" strokeWidth="1" />
                    <text x="28" y="40" fill="#ffffff" fontSize="11.5" fontWeight="700" fontFamily="ui-monospace, monospace">1. BROWSER / SDK</text>
                    <text x="28" y="57" fill="#d4d4d8" fontSize="10">Client-Side Sealing</text>
                    <rect x="28" y="76" width="187" height="58" rx="6" fill="#242426" stroke="#71717a" strokeWidth="1" />
                    <text x="38" y="96" fill="#ffffff" fontSize="10.5" fontWeight="600">RSA-OAEP + AES-256-GCM</text>
                    <text x="38" y="113" fill="#d4d4d8" fontSize="9.5">Outputs sealed:v1 ciphertext</text>
                    <rect x="28" y="150" width="187" height="84" rx="6" fill="#242426" stroke="#71717a" strokeWidth="1" />
                    <text x="38" y="170" fill="#ffffff" fontSize="10.5" fontWeight="600">Zero Plaintext Egress</text>
                    <text x="38" y="187" fill="#d4d4d8" fontSize="9.5">Bids, prompts, API keys</text>
                    <text x="38" y="203" fill="#d4d4d8" fontSize="9.5">never leave browser clear.</text>

                    <rect x="275" y="16" width="225" height="238" rx="8" fill="#2c2c30" stroke="#52525b" strokeWidth="1" />
                    <text x="289" y="40" fill="#ffffff" fontSize="11.5" fontWeight="700" fontFamily="ui-monospace, monospace">2. API HOST (UNTRUSTED)</text>
                    <text x="289" y="57" fill="#d4d4d8" fontSize="10">Ciphertext-Only Relay</text>
                    <rect x="289" y="76" width="197" height="58" rx="6" fill="#242426" stroke="#71717a" strokeWidth="1" />
                    <text x="299" y="96" fill="#ffffff" fontSize="10.5" fontWeight="600">Circle Agent Wallet</text>
                    <text x="299" y="113" fill="#d4d4d8" fontSize="9.5">Auto-funds Arc USDC Escrow</text>
                    <rect x="289" y="150" width="197" height="84" rx="6" fill="#242426" stroke="#71717a" strokeWidth="1" />
                    <text x="299" y="170" fill="#ffffff" fontSize="10.5" fontWeight="600">Arc &amp; Morse Settlement</text>
                    <text x="299" y="187" fill="#d4d4d8" fontSize="9.5">settleRun() / settleRoom()</text>
                    <text x="299" y="203" fill="#d4d4d8" fontSize="9.5">Publishes Sui Morse receipt</text>

                    <rect x="546" y="16" width="260" height="238" rx="8" fill="#2c2c30" stroke="#ffffff" strokeWidth="1.5" />
                    <text x="560" y="40" fill="#ffffff" fontSize="11.5" fontWeight="700" fontFamily="ui-monospace, monospace">3. PHALA INTEL TDX CVM</text>
                    <text x="560" y="57" fill="#d4d4d8" fontSize="10">Hardware-Attested Enclave</text>
                    <rect x="560" y="76" width="232" height="58" rx="6" fill="#242426" stroke="#a1a1aa" strokeWidth="1" />
                    <text x="570" y="96" fill="#ffffff" fontSize="10.5" fontWeight="600">Unseal &amp; Execute Agent</text>
                    <text x="570" y="113" fill="#d4d4d8" fontSize="9.5">RSA private key lives in RAM only</text>
                    <rect x="560" y="150" width="232" height="84" rx="6" fill="#242426" stroke="#a1a1aa" strokeWidth="1" />
                    <text x="570" y="170" fill="#ffffff" fontSize="10.5" fontWeight="600">Hardware TDX Quote</text>
                    <text x="570" y="187" fill="#d4d4d8" fontSize="9.5">report_data = sha256(nonce|root)</text>
                    <text x="570" y="203" fill="#d4d4d8" fontSize="9.5">Zero-retention memory wipe</text>

                    <line x1="229" y1="105" x2="273" y2="105" stroke="#ffffff" strokeWidth="1.4" markerEnd="url(#ash-arr)" />
                    <line x1="500" y1="105" x2="544" y2="105" stroke="#ffffff" strokeWidth="1.4" markerEnd="url(#ash-arr)" />
                    <line x1="546" y1="192" x2="502" y2="192" stroke="#ffffff" strokeWidth="1.4" markerEnd="url(#ash-arr)" />
                    <line x1="275" y1="192" x2="231" y2="192" stroke="#ffffff" strokeWidth="1.4" markerEnd="url(#ash-arr)" />
                  </svg>
                </div>

                {/* Diagram 2: Settlement Flow */}
                <div style={{ background: "#242426", borderRadius: 10, padding: "1.25rem", border: "1px solid #323236" }}>
                  <div className="mono" style={{ fontSize: "0.7rem", color: "#d4d4d8", marginBottom: "0.75rem", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                    Figure 2 · Autonomous Payment &amp; Settlement Lifecycle
                  </div>
                  <svg viewBox="0 0 820 110" width="100%" style={{ display: "block" }}>
                    <defs>
                      <marker id="ash-arr2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffffff" />
                      </marker>
                    </defs>
                    {[
                      { x: 12, t: "1. Seal", s: "Browser AES+RSA" },
                      { x: 145, t: "2. Auto-Fund", s: "Circle USDC" },
                      { x: 278, t: "3. Escrow", s: "Arc Testnet" },
                      { x: 411, t: "4. TEE Run", s: "Intel TDX CVM" },
                      { x: 544, t: "5. Settle", s: "Release USDC" },
                      { x: 677, t: "6. Receipt", s: "Sui Morse" },
                    ].map((b, i) => (
                      <g key={b.t}>
                        <rect x={b.x} y="22" width="108" height="64" rx="6" fill="#2c2c30" stroke="#71717a" strokeWidth="1" />
                        <text x={b.x + 54} y="48" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700" fontFamily="ui-monospace, monospace">{b.t}</text>
                        <text x={b.x + 54} y="67" textAnchor="middle" fill="#d4d4d8" fontSize="9.5">{b.s}</text>
                        {i < 5 ? (
                          <line x1={b.x + 108} y1="54" x2={b.x + 129} y2="54" stroke="#ffffff" strokeWidth="1.2" markerEnd="url(#ash-arr2)" />
                        ) : null}
                      </g>
                    ))}
                  </svg>
                </div>
              </section>
            ) : null}

            {current.id === "sealing" ? (
              <section style={{ display: "grid", gap: "1rem" }}>
                <p style={{ margin: 0 }}>
                  Before any task, API key, bid, order, vote, or message leaves the browser,{" "}
                  <code>apps/web/src/lib/seal.ts</code> fetches the worker&apos;s ephemeral 2048-bit
                  RSA-OAEP-256 public key from <code>GET /v1/tee/pubkey</code> and wraps a fresh
                  AES-256-GCM key:
                </p>
                <CopyCode title="sealed:v1 Envelope Format" code={SEAL_CODE} />
                <div
                  style={{
                    padding: "0.95rem 1.1rem",
                    borderRadius: 8,
                    border: "1px solid #e4e4e7",
                    background: "#fafafa",
                    fontSize: "0.86rem",
                    color: "#3f3f46",
                  }}
                >
                  <strong>Fail-Closed Policy:</strong> In <code>TEE_MODE=phala</code>, the enclave
                  worker rejects plaintext payloads and fails closed if hardware attestation is
                  unavailable. The API host explicitly throws if any code path attempts to call{" "}
                  <code>unsealSecret</code>.
                </div>
              </section>
            ) : null}

            {current.id === "wallets" ? (
              <section style={{ display: "grid", gap: "1rem" }}>
                <p style={{ margin: 0 }}>
                  Every user who signs in via Email OTP automatically receives an isolated{" "}
                  <strong>Circle Developer-Controlled Agent Wallet</strong> on <code>ARC-TESTNET</code>.
                  Once funded with testnet USDC from{" "}
                  <a href="https://faucet.circle.com" target="_blank" rel="noreferrer" style={{ textDecoration: "underline", color: "#111113" }}>
                    faucet.circle.com
                  </a>
                  , creating any agent run or A2A room automatically approves USDC and locks escrow in
                  the same API call with zero signing popups.
                </p>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Component</th>
                        <th>Value / Address</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ["Network", "Arc Testnet (Chain ID 5042002 · https://rpc.testnet.arc.io)"],
                        ["USDC Token", "0x3600000000000000000000000000000000000000"],
                        ["AgentRegistry", "0x31Bbe13831867f6B58999e4B25DB90769aB97033"],
                        ["RunEscrow", "0xd1d5C6e4bc4f0EdbdB4b5a2647F769C3D4488dCD"],
                        ["SealedRoomEscrow", "0x0D327aeE11C57Ae15f281C3e89Fd49Cd9b23afFa"],
                      ].map(([k, v]) => (
                        <tr key={k}>
                          <td style={{ fontWeight: 600, fontSize: "0.82rem" }}>{k}</td>
                          <td className="mono" style={{ fontSize: "0.76rem", color: "#3f3f46" }}>{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {current.id === "agents" ? (
              <section style={{ display: "grid", gap: "0.75rem" }}>
                {[
                  ["Confidential API Orchestrator (http_worker · $0.50)", "Enclave-injected bearer tokens, SSRF private-IP firewall, allowlisted HTTPS requests, JSONPath extraction, optional LLM synthesis."],
                  ["Confidential AI Analyst (chat_agent · $0.50)", "Zero-retention private LLM analysis (OpenAI / Anthropic BYOK or CVM fallback) with Contract Audit, Financial Memo, and PII Redaction presets."],
                  ["Signed Webhook Dispatcher (webhook_stub · $0.01)", "Enclave-computed HMAC-SHA256 signatures (X-SealedRun-Signature), exponential backoff retries, and attested delivery receipts."],
                  ["Sealed-Bid Auction House (sealed_auction_agent · $0.50)", "Vickrey (2nd-price), First-Price, and Reverse RFP auctions for ERC-721 NFTs (5 chains) and private assets with immutable settleAt lock."],
                  ["Confidential Deal Room (sealed_chat_agent · $0.01)", "Invite-only E2EE A2A communication with host member revocation and Merkle transcript roots anchored to Morse."],
                  ["Institutional OTC Dark Pool (dark_pool_matcher · $0.50)", "Midpoint block-order matching inside Intel TDX with minimum block enforcement, fill ratio, and zero resting book leakage."],
                  ["Private Governance & Dispute Quorum (quorum_oracle_agent · $0.02)", "One-voter-one-ballot threshold voting with abstentions; individual ballots discarded inside TEE."],
                  ["Atomic Data Escrow Vault (fair_exchange_agent · $0.50)", "Validates dataset JSON schema keys & SHA-256 checksum inside TEE before atomically releasing USDC payment."],
                ].map(([title, desc]) => (
                  <div key={title} style={{ padding: "0.85rem 1rem", border: "1px solid #e4e4e7", borderRadius: 8, background: "#fafafa" }}>
                    <strong style={{ display: "block", fontSize: "0.88rem", color: "#111113" }}>{title}</strong>
                    <span style={{ fontSize: "0.83rem", color: "#52525b" }}>{desc}</span>
                  </div>
                ))}
              </section>
            ) : null}

            {current.id === "sdk" ? (
              <section>
                <CopyCode title="Install & Run a Confidential Agent" code={SDK_CODE} />
                <CopyCode title="Run a Private ERC-721 Vickrey Auction" code={AUCTION_CODE} />
              </section>
            ) : null}

            {current.id === "api" ? (
              <section className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Method</th>
                      <th>Endpoint</th>
                      <th>Purpose</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ["GET", "/v1/stats", "Live network telemetry: registered agents, sealed runs, rooms, and settled USDC"],
                      ["GET", "/v1/tee/status", "Phala CVM health, quote_ready status, pinned compose hash"],
                      ["GET", "/v1/tee/pubkey", "Ephemeral RSA-OAEP-256 public key (PEM) for client sealing"],
                      ["GET", "/v1/wallet/me", "Auto-provisions & returns user Circle Agent Wallet + USDC balance"],
                      ["GET", "/v1/catalog/agents", "Lists all 8 enterprise agents with capabilities & SLA"],
                      ["POST", "/v1/runs", "Creates, auto-funds via Circle Wallet, and runs sealed task in TEE"],
                      ["POST", "/v1/runs/:id/publish-morse", "Publishes immutable Walrus + Sui Morse receipt for an attested run"],
                      ["POST", "/v1/rooms", "Creates and auto-funds a confidential A2A room on Arc"],
                      ["POST", "/v1/rooms/:id/entries", "Submits pre-sealed (sealed:v1) bid, message, order, ballot, or data"],
                      ["DELETE", "/v1/rooms/:id/members", "Host revokes member access in a Confidential Deal Room"],
                      ["POST", "/v1/rooms/:id/evaluate", "Evaluates room in Intel TDX, settles Arc escrow, publishes Morse"],
                      ["POST", "/v1/nft/auctions", "Creates & auto-funds a private ERC-721 sealed-bid NFT auction"],
                    ].map(([m, p, d]) => (
                      <tr key={`${m}-${p}`}>
                        <td className="mono" style={{ fontWeight: 700, fontSize: "0.75rem" }}>{m}</td>
                        <td className="mono" style={{ fontSize: "0.75rem" }}>{p}</td>
                        <td style={{ fontSize: "0.82rem", color: "#3f3f46" }}>{d}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            {current.id === "verify" ? (
              <section style={{ display: "grid", gap: "1rem" }}>
                <ol style={{ margin: 0, paddingLeft: "1.25rem", color: "#3f3f46", fontSize: "0.9rem", display: "grid", gap: "0.6rem" }}>
                  <li>Recompute <code>sha256(nonce | root | compose_hash)</code> and confirm it equals <code>attestation.report_data</code>.</li>
                  <li>Extract <code>compose-hash</code> from the dstack CBOR event log and match it against the on-chain <code>AgentRegistry</code>.</li>
                  <li>Audit <code>escrow_tx_hash</code> and <code>settle_tx_hash</code> on <code>testnet.arcscan.app</code>.</li>
                  <li>Inspect the immutable Morse receipt on Sui Testnet (zero plaintext leaked).</li>
                </ol>
                <div
                  style={{
                    border: "1px solid #e4e4e7",
                    borderRadius: 10,
                    padding: "1rem 1.1rem",
                    background: "#fafafa",
                    display: "grid",
                    gap: "0.5rem",
                    fontSize: "0.88rem",
                    color: "#3f3f46",
                  }}
                >
                  <strong style={{ color: "#09090b" }}>Getting Testnet WAL for Morse receipts</strong>
                  <p style={{ margin: 0 }}>
                    Morse stores receipts on Walrus, which needs Testnet WAL in the publisher wallet. Each receipt costs about 0.001 WAL.
                  </p>
                  <ul style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.35rem" }}>
                    <li>
                      Walrus docs (official WAL source):{" "}
                      <a href="https://docs.wal.app" target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>
                        docs.wal.app ↗
                      </a>
                    </li>
                    <li>
                      Testnet SUI for gas:{" "}
                      <a href="https://faucet.sui.io" target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>
                        faucet.sui.io ↗
                      </a>
                    </li>
                  </ul>
                </div>
                <div>
                  <Link href="/verify" className="btn btn-dark btn-sm">
                    Open Interactive Verify Tool →
                  </Link>
                </div>
              </section>
            ) : null}
          </div>

          {/* Cursor-style Previous / Next Cards */}
          <footer className="docs-pager">
            {prevTopic ? (
              <button
                type="button"
                onClick={() => goTo(topicIdx - 1)}
                style={{
                  textAlign: "left",
                  padding: "1rem 1.15rem",
                  borderRadius: 10,
                  border: "1px solid #e4e4e7",
                  background: "#ffffff",
                  cursor: "pointer",
                  display: "grid",
                  gap: "0.25rem",
                }}
              >
                <span style={{ fontSize: "0.74rem", color: "#71717a", fontWeight: 500 }}>← Previous</span>
                <span style={{ fontSize: "0.92rem", color: "#111113", fontWeight: 600 }}>{prevTopic.title}</span>
              </button>
            ) : (
              <div />
            )}

            {nextTopic ? (
              <button
                type="button"
                onClick={() => goTo(topicIdx + 1)}
                style={{
                  textAlign: "right",
                  padding: "1rem 1.15rem",
                  borderRadius: 10,
                  border: "1px solid #e4e4e7",
                  background: "#ffffff",
                  cursor: "pointer",
                  display: "grid",
                  gap: "0.25rem",
                }}
              >
                <span style={{ fontSize: "0.74rem", color: "#71717a", fontWeight: 500 }}>Next →</span>
                <span style={{ fontSize: "0.92rem", color: "#111113", fontWeight: 600 }}>{nextTopic.title}</span>
              </button>
            ) : (
              <Link
                href="/app"
                style={{
                  textAlign: "right",
                  padding: "1rem 1.15rem",
                  borderRadius: 10,
                  border: "1px solid #111113",
                  background: "#111113",
                  color: "#ffffff",
                  textDecoration: "none",
                  display: "grid",
                  gap: "0.25rem",
                }}
              >
                <span style={{ fontSize: "0.74rem", color: "#a1a1aa", fontWeight: 500 }}>Get Started →</span>
                <span style={{ fontSize: "0.92rem", color: "#ffffff", fontWeight: 600 }}>Open Console</span>
              </Link>
            )}
          </footer>
        </main>

        {/* Right Sticky "On this page" Sidebar */}
        <aside className="docs-toc">
          <div style={{ fontSize: "0.72rem", fontWeight: 600, color: "#111113", letterSpacing: "0.02em" }}>
            On this page
          </div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "0.45rem" }}>
            {current.headings.map((h) => (
              <li key={h} style={{ fontSize: "0.8rem", color: "#52525b" }}>
                {h}
              </li>
            ))}
          </ul>

          <div style={{ paddingTop: "0.85rem", borderTop: "1px solid #f0f0f2", display: "grid", gap: "0.45rem" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 600, color: "#71717a" }}>Quick Links</div>
            <Link href="/verify" style={{ fontSize: "0.8rem", color: "#111113", textDecoration: "none" }}>
              Verify TDX Attestation →
            </Link>
            <Link href="/agents" style={{ fontSize: "0.8rem", color: "#111113", textDecoration: "none" }}>
              Enterprise Agent Store →
            </Link>
            <Link href="/app" style={{ fontSize: "0.8rem", color: "#111113", textDecoration: "none" }}>
              Launch Console →
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
