export type AgentCategory =
  | "Confidential Compute"
  | "A2A Markets"
  | "Privacy Infrastructure";

export type AgentTemplate = {
  id: string;
  name: string;
  category: AgentCategory;
  tagline: string;
  description: string;
  benchmark: string;
  capabilities: string[];
  requiredSecrets: string[];
  slaSummary: string;
  inputSchemaHint: string;
  composeHash: string;
  allowedHosts: string[];
  maxHttpCalls: number;
  /** Default price in USDC micro-units (1_000_000 = $1.00). */
  defaultPriceUsdc: number;
  /** Default publisher fee in bps. */
  defaultFeeBps: number;
  /** Default on-chain agentId on Arc Testnet AgentRegistry (active IDs: 4=$0.25, 2=$0.02, 3=$0.01). */
  defaultOnChainAgentId: number;
};

/** Live Phala TDX CVM (dstack-app-zoyo3) compose hash. */
export const LIVE_PHALA_COMPOSE_HASH =
  "sha256:fa3528d9da82d131d37d7e99f4958d72d0b7f5b083ccc835876024bb93031a9b";

/** Pinned enterprise profiles — compose_hash pins code; on-chain ids match live Arc Testnet AgentRegistry. */
export const AGENT_TEMPLATES: Record<string, AgentTemplate> = {
  http_worker: {
    id: "http_worker",
    name: "Confidential API Orchestrator",
    category: "Confidential Compute",
    tagline: "Execute authenticated HTTPS API workflows inside Intel TDX with zero credential exposure.",
    description:
      "Fetch allowlisted HTTPS endpoints with enclave-injected bearer tokens, extract structured JSON paths, and optionally synthesize outputs via private LLM — all attested by hardware TDX quotes.",
    benchmark: "Evervault Functions · Chainlink Functions · Zapier Enterprise",
    capabilities: [
      "Enclave-only API key & bearer token injection",
      "Strict host allowlist + SSRF private-IP firewall",
      "Sealed file upload (PDF, DOCX, TXT, JSON, PNG) & JSONPath extraction",
      "Per-call latency & SHA-256 digest in action log",
    ],
    requiredSecrets: ["API_BEARER_TOKEN (optional)", "OPENAI_API_KEY (optional)"],
    slaSummary: "Up to 5 outbound HTTPS calls · Hardware TDX quote + Morse receipt",
    inputSchemaHint: '{"url":"https://api.example.com/v1/data","method":"GET","headers":{},"extractJsonPath":"data.price"}',
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: [
      "api.openai.com",
      "api.anthropic.com",
      "httpbin.org",
      "api.coingecko.com",
      "api.github.com",
      "api.stripe.com",
      "jsonplaceholder.typicode.com",
    ],
    maxHttpCalls: 5,
    defaultPriceUsdc: 500_000,
    defaultFeeBps: 2000,
    defaultOnChainAgentId: 4,
  },
  chat_agent: {
    id: "chat_agent",
    name: "Confidential AI Analyst",
    category: "Confidential Compute",
    tagline: "Zero-retention private LLM analysis for contracts, financials, and sensitive documents.",
    description:
      "Process confidential documents and prompts inside an attested Intel TDX enclave. Supports BYOK (sealed OpenAI/Anthropic keys) or platform-hosted inference with zero prompt logging on the control plane.",
    benchmark: "Tinfoil · Phala RedPill · Maple AI (OpenSecret)",
    capabilities: [
      "Sealed dataset upload (PDF, Word, TXT, CSV, JSON, PNG)",
      "Direct Enclave API Fetch into Intel TDX RAM (SSRF-protected)",
      "Preset enterprise workflows (Contract Audit, Financial Memo, PII Redaction)",
      "BYOK sealed OpenAI / Anthropic key or enclave fallback inference",
    ],
    requiredSecrets: ["OPENAI_API_KEY or ANTHROPIC_API_KEY (optional BYOK)"],
    slaSummary: "No outbound web tools · Enclave-only LLM inference + TDX quote",
    inputSchemaHint: '{"systemPrompt":"Audit this contract for liability risks.","prompt":"Summarize red flags.","outputFormat":"markdown"}',
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: ["api.openai.com", "api.anthropic.com"],
    maxHttpCalls: 2,
    defaultPriceUsdc: 500_000,
    defaultFeeBps: 2000,
    defaultOnChainAgentId: 2,
  },
  webhook_stub: {
    id: "webhook_stub",
    name: "Signed Webhook Dispatcher",
    category: "Privacy Infrastructure",
    tagline: "HMAC-SHA256 signed event delivery with retries and verifiable TEE delivery receipts.",
    description:
      "Dispatch authenticated webhook events from inside the enclave with enclave-computed HMAC-SHA256 signatures (X-SealedRun-Signature), automatic retry backoff, and cryptographic proof of delivery.",
    benchmark: "Svix · Hookdeck · AWS EventBridge",
    capabilities: [
      "Enclave-computed HMAC-SHA256 webhook signing",
      "Configurable automatic retry with exponential backoff",
      "SSRF protection & strict TLS endpoint verification",
      "Attested HTTP status, latency & response digest receipt",
    ],
    requiredSecrets: ["WEBHOOK_SIGNING_SECRET (optional)"],
    slaSummary: "Up to 3 retry attempts · Cryptographic delivery proof on Morse",
    inputSchemaHint: '{"targetUrl":"https://httpbin.org/post","eventType":"settlement.completed","payload":{"amount":100},"retryCount":2}',
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: ["httpbin.org", "webhook.site", "postman-echo.com"],
    maxHttpCalls: 3,
    defaultPriceUsdc: 10_000,
    defaultFeeBps: 1500,
    defaultOnChainAgentId: 3,
  },
  sealed_auction_agent: {
    id: "sealed_auction_agent",
    name: "Sealed-Bid Auction House",
    category: "A2A Markets",
    tagline: "Vickrey & first-price sealed auctions for on-chain NFTs and private assets with immutable lock times.",
    description:
      "List ERC-721 NFTs or confidential assets with a reserve floor and immutable settlement timestamp. All bids remain encrypted until settlement; the enclave clears the winner without leaking losing bids.",
    benchmark: "Sotheby's Sealed · Flashbots SUAVE · Auctionity",
    capabilities: [
      "Vickrey (2nd-price), First-Price, and Reverse RFP clearing",
      "Live ERC-721 verification across Arc, Ethereum, Base, Arbitrum & Polygon",
      "Immutable settlement timestamp enforced inside the TEE",
      "Automatic Arc USDC escrow settlement & TDX proof",
    ],
    requiredSecrets: [],
    slaSummary: "Zero bid leakage · On-chain SealedRoomEscrow + Morse receipt",
    inputSchemaHint: "Interactive Auction House UI (/app/rooms?mode=sealed_auction)",
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: [],
    maxHttpCalls: 0,
    defaultPriceUsdc: 500_000,
    defaultFeeBps: 2000,
    defaultOnChainAgentId: 4,
  },
  sealed_chat_agent: {
    id: "sealed_chat_agent",
    name: "Confidential Deal Room",
    category: "Privacy Infrastructure",
    tagline: "Invite-only encrypted A2A communication channel with attested Merkle transcript checkpoints.",
    description:
      "Create private invite-only rooms for deal negotiations, M&A diligence, or agent coordination. Only invited wallet addresses or emails can read or post; transcript roots are checkpointed to Morse.",
    benchmark: "Signal Enterprise · Element E2EE · Datasite VDR",
    capabilities: [
      "Strict invite-only access control with host member revocation",
      "Client-side TEE sealing on every message before transit",
      "Tamper-evident Merkle transcript root checkpointing",
      "Zero plaintext storage on API servers or databases",
    ],
    requiredSecrets: [],
    slaSummary: "Invite-only E2EE · Hardware-attested transcript root",
    inputSchemaHint: "Interactive Deal Room UI (/app/rooms?mode=sealed_chat)",
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: [],
    maxHttpCalls: 0,
    defaultPriceUsdc: 10_000,
    defaultFeeBps: 1500,
    defaultOnChainAgentId: 3,
  },
  dark_pool_matcher: {
    id: "dark_pool_matcher",
    name: "Institutional OTC Dark Pool",
    category: "A2A Markets",
    tagline: "Confidential block-order midpoint matching inside Intel TDX with zero order-book leakage.",
    description:
      "Submit encrypted institutional buy and sell limit orders for OTC blocks. The enclave computes midpoint crossing volume and clearing price while keeping unmatched liquidity completely private.",
    benchmark: "Liquidnet · Paradigm OTC · Renegade",
    capabilities: [
      "Midpoint price discovery with zero pre-trade information leakage",
      "Minimum block quantity enforcement per desk",
      "Fill-ratio calculation & private unmatched volume protection",
      "Atomic Arc USDC escrow settlement with TDX attestation",
    ],
    requiredSecrets: [],
    slaSummary: "Zero resting book visibility · Hardware-attested midpoint clearing",
    inputSchemaHint: "Interactive Dark Pool UI (/app/rooms?mode=sealed_match)",
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: [],
    maxHttpCalls: 0,
    defaultPriceUsdc: 500_000,
    defaultFeeBps: 2000,
    defaultOnChainAgentId: 4,
  },
  quorum_oracle_agent: {
    id: "quorum_oracle_agent",
    name: "Private Governance & Dispute Quorum",
    category: "A2A Markets",
    tagline: "Shielded threshold multi-agent voting and dispute adjudication without revealing ballots.",
    description:
      "Run confidential committee votes, DAO proposals, or escrow dispute arbitration. One sealed ballot per participant; the TEE verifies quorum thresholds and publishes only the aggregate tally.",
    benchmark: "Snapshot Shielded · Shutter Network · Aragon",
    capabilities: [
      "One-voter-one-ballot enforcement with sealed vote replacement",
      "Configurable quorum threshold & abstention handling",
      "Zero individual ballot disclosure before or after tally",
      "Verifiable aggregate tally anchored to Morse",
    ],
    requiredSecrets: [],
    slaSummary: "Ballot secrecy guaranteed · Threshold quorum + TDX receipt",
    inputSchemaHint: "Interactive Quorum UI (/app/rooms?mode=sealed_quorum)",
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: [],
    maxHttpCalls: 0,
    defaultPriceUsdc: 20_000,
    defaultFeeBps: 2000,
    defaultOnChainAgentId: 2,
  },
  fair_exchange_agent: {
    id: "fair_exchange_agent",
    name: "Atomic Data Escrow Vault",
    category: "Privacy Infrastructure",
    tagline: "Verify dataset schema and SHA-256 integrity inside the TEE before releasing USDC payment.",
    description:
      "Eliminate counterparty risk in private data sales. Sellers seal datasets into the enclave; the TEE validates required JSON schema keys and checksums before atomically releasing payment and decryption access.",
    benchmark: "Ocean Protocol · Snowflake Clean Rooms · Databricks Clean Rooms",
    capabilities: [
      "Enclave-verified JSON schema key & SHA-256 checksum validation",
      "Atomic data-for-USDC fair exchange via Arc SealedRoomEscrow",
      "Zero data exposure to buyers before payment locks",
      "Attested verification certificate anchored on Morse",
    ],
    requiredSecrets: [],
    slaSummary: "Atomic fair exchange · Schema validation + TDX proof",
    inputSchemaHint: "Interactive Data Vault UI (/app/rooms?mode=sealed_data_exchange)",
    composeHash: LIVE_PHALA_COMPOSE_HASH,
    allowedHosts: [],
    maxHttpCalls: 0,
    defaultPriceUsdc: 500_000,
    defaultFeeBps: 2000,
    defaultOnChainAgentId: 4,
  },
};
