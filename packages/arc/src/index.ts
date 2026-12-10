import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createHash } from "node:crypto";

/** Arc testnet */
export const ARC_TESTNET = {
  id: 5042002,
  name: "Arc Testnet",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.testnet.arc.io"] } },
  blockExplorers: {
    default: { name: "Arc Explorer", url: "https://explorer.testnet.arc.io" },
  },
} as const;

export const ARC_USDC = "0x3600000000000000000000000000000000000000" as Address;

export const escrowAbi = parseAbi([
  "function fundRun(bytes32 runId, uint256 agentId, uint96 amount)",
  "function settle(bytes32 runId)",
  "function settleWithReceipt(bytes32 runId, bytes32 actionLogRoot, bytes32 reportData, string morseEntry)",
  "function refund(bytes32 runId)",
  "function claimExpiredRefund(bytes32 runId)",
  "function claimWithdrawal(address to)",
  "function getEscrow(bytes32 runId) view returns ((address payer, address publisher, uint256 agentId, uint96 amount, uint16 publisherFeeBps, uint16 platformFeeBps, uint64 fundedAt, uint8 status, bytes32 actionLogRoot, bytes32 reportData, string morseEntry))",
  "function usdc() view returns (address)",
  "event RunFunded(bytes32 indexed runId, uint256 indexed agentId, address indexed payer, uint96 amount)",
  "event RunSettled(bytes32 indexed runId, uint256 indexed agentId, uint96 toPublisher, uint96 toTreasury, uint96 platformFee, bytes32 actionLogRoot, bytes32 reportData, string morseEntry)",
  "event RunRefunded(bytes32 indexed runId, address indexed payer, uint96 amount)",
]);

export const roomEscrowAbi = parseAbi([
  "function createRoom(bytes32 roomId, uint8 mode, bytes32 composeHash, uint96 maxBudgetUsdc, uint64 deadline)",
  "function commitEntry(bytes32 roomId, bytes32 payloadHash)",
  "function fundRoom(bytes32 roomId, uint96 amount)",
  "function settleRoom(bytes32 roomId, address recipient, uint96 clearingAmount, bytes32 transcriptRoot, bytes32 reportData, string morseEntry)",
  "function refundRoom(bytes32 roomId)",
  "function claimExpiredRoomRefund(bytes32 roomId)",
  "function claimWithdrawal(address to)",
  "function getRoom(bytes32 roomId) view returns ((address requester, uint8 mode, uint8 status, bytes32 composeHash, uint96 maxBudgetUsdc, uint96 fundedAmount, uint96 clearingAmount, uint16 feeBpsSnapshot, uint64 deadline, uint32 entryCount, address recipient, bytes32 transcriptRoot, bytes32 reportData, string morseEntry))",
]);

export const erc20Abi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
]);

export type EscrowStatus = "none" | "funded" | "settled" | "refunded";
export type RoomEscrowStatus = "none" | "open" | "funded" | "settled" | "refunded";

export type TxResult =
  | { ok: true; tx_hash: string; mode: "live" }
  | { ok: false; error: string };

function rpcUrl(): string {
  return process.env.ARC_RPC_URL?.trim() || "https://rpc.testnet.arc.io";
}

export function escrowConfigured(): boolean {
  return Boolean(
    process.env.RUN_ESCROW_ADDRESS?.trim() &&
      process.env.ARC_OPERATOR_KEY?.trim() &&
      /^0x[a-fA-F0-9]{40}$/.test(process.env.RUN_ESCROW_ADDRESS.trim()),
  );
}

/** Map API run cuid → bytes32 for on-chain id. */
export function runIdToBytes32(runId: string): Hex {
  return keccak256(stringToHex(runId));
}

export function explorerTxUrl(txHash: string): string {
  return `https://explorer.testnet.arc.io/tx/${txHash}`;
}

export async function readUsdcBalance(address: string): Promise<bigint> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) return 0n;
  try {
    const client = publicClient();
    const usdcAddr = (process.env.ARC_USDC_TOKEN_ADDRESS?.trim() || ARC_USDC) as Address;
    return await client.readContract({
      address: usdcAddr,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [address as Address],
    });
  } catch {
    return 0n;
  }
}

function publicClient() {
  return createPublicClient({
    chain: {
      id: ARC_TESTNET.id,
      name: ARC_TESTNET.name,
      nativeCurrency: ARC_TESTNET.nativeCurrency,
      rpcUrls: ARC_TESTNET.rpcUrls,
    },
    transport: http(rpcUrl()),
  });
}

function operatorWallet() {
  const key = process.env.ARC_OPERATOR_KEY!.trim() as Hex;
  const account = privateKeyToAccount(key.startsWith("0x") ? key : (`0x${key}` as Hex));
  return createWalletClient({
    account,
    chain: {
      id: ARC_TESTNET.id,
      name: ARC_TESTNET.name,
      nativeCurrency: ARC_TESTNET.nativeCurrency,
      rpcUrls: ARC_TESTNET.rpcUrls,
    },
    transport: http(rpcUrl()),
  });
}

export async function readEscrowStatus(runId: string): Promise<{
  status: EscrowStatus;
  payer?: string;
  amount?: string;
  agentId?: string;
  mode: "live";
}> {
  if (!escrowConfigured()) {
    throw new Error("Arc escrow not configured (RUN_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)");
  }
  const client = publicClient();
  const escrow = process.env.RUN_ESCROW_ADDRESS!.trim() as Address;
  const row = await client.readContract({
    address: escrow,
    abi: escrowAbi,
    functionName: "getEscrow",
    args: [runIdToBytes32(runId)],
  });
  const statusMap: EscrowStatus[] = ["none", "funded", "settled", "refunded"];
  return {
    status: statusMap[row.status] ?? "none",
    payer: row.payer,
    amount: row.amount.toString(),
    agentId: row.agentId.toString(),
    mode: "live",
  };
}

/** Operator settle after attested_ok. */
export async function settleRun(runId: string): Promise<TxResult> {
  if (!escrowConfigured()) {
    return { ok: false, error: "Arc escrow not configured (RUN_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)" };
  }
  try {
    const wallet = operatorWallet();
    const escrow = process.env.RUN_ESCROW_ADDRESS!.trim() as Address;
    const hash = await wallet.writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "settle",
      args: [runIdToBytes32(runId)],
      chain: null,
    });
    const client = publicClient();
    await client.waitForTransactionReceipt({ hash });
    return { ok: true, tx_hash: hash, mode: "live" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "settle failed" };
  }
}

/** Operator refund after failed run. */
export async function refundRun(runId: string): Promise<TxResult> {
  if (!escrowConfigured()) {
    return { ok: false, error: "Arc escrow not configured (RUN_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)" };
  }
  try {
    const wallet = operatorWallet();
    const escrow = process.env.RUN_ESCROW_ADDRESS!.trim() as Address;
    const hash = await wallet.writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "refund",
      args: [runIdToBytes32(runId)],
      chain: null,
    });
    const client = publicClient();
    await client.waitForTransactionReceipt({ hash });
    return { ok: true, tx_hash: hash, mode: "live" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "refund failed" };
  }
}

/** Confirm fund on-chain. */
export async function confirmFund(input: {
  run_id: string;
  expected_amount_usdc_micro: number;
  tx_hash?: string;
}): Promise<TxResult & { payer?: string }> {
  if (!escrowConfigured()) {
    return { ok: false, error: "Arc escrow not configured (RUN_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)" };
  }
  try {
    const status = await readEscrowStatus(input.run_id);
    if (status.status !== "funded") {
      return { ok: false, error: `Escrow status is ${status.status}, expected funded` };
    }
    if (status.amount && BigInt(status.amount) !== BigInt(input.expected_amount_usdc_micro)) {
      return { ok: false, error: "Funded amount mismatch" };
    }
    return {
      ok: true,
      tx_hash: input.tx_hash || `onchain:${input.run_id}`,
      mode: "live",
      payer: status.payer,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "confirm fund failed" };
  }
}

export function roomEscrowConfigured(): boolean {
  return Boolean(
    process.env.ROOM_ESCROW_ADDRESS?.trim() &&
      process.env.ARC_OPERATOR_KEY?.trim() &&
      /^0x[a-fA-F0-9]{40}$/.test(process.env.ROOM_ESCROW_ADDRESS.trim()),
  );
}

export async function readRoomEscrowStatus(roomId: string): Promise<{
  status: RoomEscrowStatus;
  requester?: string;
  fundedAmount?: string;
  mode: "live";
}> {
  if (!roomEscrowConfigured()) {
    throw new Error("Arc room escrow not configured (ROOM_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)");
  }
  const client = publicClient();
  const escrow = process.env.ROOM_ESCROW_ADDRESS!.trim() as Address;
  const row = await client.readContract({
    address: escrow,
    abi: roomEscrowAbi,
    functionName: "getRoom",
    args: [runIdToBytes32(roomId)],
  });
  const statusMap: RoomEscrowStatus[] = ["none", "open", "funded", "settled", "refunded"];
  return {
    status: statusMap[row.status] ?? "none",
    requester: row.requester,
    fundedAmount: row.fundedAmount.toString(),
    mode: "live",
  };
}

/** Confirm on-chain funding on SealedRoomEscrow. */
export async function confirmRoomFund(input: {
  room_id: string;
  expected_amount_usdc_micro: number;
  tx_hash?: string;
}): Promise<TxResult & { payer?: string }> {
  if (!roomEscrowConfigured()) {
    return { ok: false, error: "Arc room escrow not configured (ROOM_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)" };
  }
  try {
    const status = await readRoomEscrowStatus(input.room_id);
    if (status.status !== "funded") {
      return { ok: false, error: `Room escrow status is ${status.status}, expected funded` };
    }
    if (status.fundedAmount && BigInt(status.fundedAmount) < BigInt(input.expected_amount_usdc_micro)) {
      return { ok: false, error: "Funded room amount below expected minimum" };
    }
    return {
      ok: true,
      tx_hash: input.tx_hash || `onchain-room:${input.room_id}`,
      mode: "live",
      payer: status.requester,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "confirm room fund failed" };
  }
}

/** Generate a fresh EVM EOA keypair for a per-user autonomous A2A agent wallet. */
export function createNewAgentWallet(): { address: Address; privateKey: Hex } {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  return { address: account.address, privateKey };
}

function walletFromKey(privateKey: string) {
  const normalized = (privateKey.startsWith("0x") ? privateKey : `0x${privateKey}`) as Hex;
  const account = privateKeyToAccount(normalized);
  return createWalletClient({
    account,
    chain: {
      id: ARC_TESTNET.id,
      name: ARC_TESTNET.name,
      nativeCurrency: ARC_TESTNET.nativeCurrency,
      rpcUrls: ARC_TESTNET.rpcUrls,
    },
    transport: http(rpcUrl()),
  });
}

/** Autonomous per-user agent wallet: approve (if needed) + fundRun on RunEscrow with zero popups. */
export async function autonomousFundRunOnChain(input: {
  private_key: string;
  run_id: string;
  on_chain_agent_id: number;
  amount_usdc_micro: number;
}): Promise<TxResult> {
  if (!escrowConfigured()) {
    return { ok: false, error: "Arc escrow not configured (RUN_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)" };
  }
  try {
    const client = publicClient();
    const wallet = walletFromKey(input.private_key);
    const escrow = process.env.RUN_ESCROW_ADDRESS!.trim() as Address;
    const usdcAddr = (process.env.ARC_USDC_TOKEN_ADDRESS?.trim() || ARC_USDC) as Address;
    const amount = BigInt(input.amount_usdc_micro);

    const bal = await readUsdcBalance(wallet.account.address);
    if (bal < amount) {
      return {
        ok: false,
        error: `Insufficient USDC in your agent wallet (${wallet.account.address}). Balance: $${(Number(bal) / 1e6).toFixed(2)}, required: $${(Number(amount) / 1e6).toFixed(2)}. Fund it at faucet.circle.com.`,
      };
    }

    const allowance = await client.readContract({
      address: usdcAddr,
      abi: erc20Abi,
      functionName: "allowance",
      args: [wallet.account.address, escrow],
    });
    if (allowance < amount) {
      const approveAmount = amount > 100_000_000n ? amount : 100_000_000n;
      const approveHash = await wallet.writeContract({
        address: usdcAddr,
        abi: erc20Abi,
        functionName: "approve",
        args: [escrow, approveAmount],
        chain: null,
      });
      await client.waitForTransactionReceipt({ hash: approveHash });
    }

    const fundHash = await wallet.writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "fundRun",
      args: [runIdToBytes32(input.run_id), BigInt(input.on_chain_agent_id), amount],
      chain: null,
    });
    await client.waitForTransactionReceipt({ hash: fundHash });
    return { ok: true, tx_hash: fundHash, mode: "live" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "autonomousFundRunOnChain failed" };
  }
}

/** Autonomous A2A agent wallet: approve (if needed) + createRoom + fundRoom on SealedRoomEscrow with zero user popups. */
export async function autonomousFundRoomOnChain(input: {
  private_key: string;
  room_id: string;
  mode_index: number;
  compose_hash: string;
  amount_usdc_micro: number;
  deadline_sec?: number;
}): Promise<TxResult> {
  if (!roomEscrowConfigured()) {
    return { ok: false, error: "Arc room escrow not configured (ROOM_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)" };
  }
  try {
    const client = publicClient();
    const wallet = walletFromKey(input.private_key);
    const escrow = process.env.ROOM_ESCROW_ADDRESS!.trim() as Address;
    const usdcAddr = (process.env.ARC_USDC_TOKEN_ADDRESS?.trim() || ARC_USDC) as Address;
    const roomIdBytes32 = runIdToBytes32(input.room_id);
    const composeHashBytes32 = runIdToBytes32(input.compose_hash);
    const amount = BigInt(input.amount_usdc_micro);
    const deadline = BigInt(input.deadline_sec ?? Math.floor(Date.now() / 1000) + 7 * 24 * 3600);

    const bal = await readUsdcBalance(wallet.account.address);
    if (bal < amount) {
      return {
        ok: false,
        error: `Insufficient USDC in your agent wallet (${wallet.account.address}). Balance: $${(Number(bal) / 1e6).toFixed(2)}, required: $${(Number(amount) / 1e6).toFixed(2)}. Fund it at faucet.circle.com.`,
      };
    }

    // 1. Ensure USDC allowance (approve $100 USDC once to avoid repeated approve txs)
    const allowance = await client.readContract({
      address: usdcAddr,
      abi: erc20Abi,
      functionName: "allowance",
      args: [wallet.account.address, escrow],
    });
    if (allowance < amount) {
      const approveAmount = amount > 100_000_000n ? amount : 100_000_000n;
      const approveHash = await wallet.writeContract({
        address: usdcAddr,
        abi: erc20Abi,
        functionName: "approve",
        args: [escrow, approveAmount],
        chain: null,
      });
      await client.waitForTransactionReceipt({ hash: approveHash });
    }

    // 2. Create room on-chain if not yet created
    const current = await readRoomEscrowStatus(input.room_id);
    if (current.status === "funded" || current.status === "settled") {
      return { ok: true, tx_hash: `onchain-room:${input.room_id}`, mode: "live" };
    }
    if (current.status === "none") {
      const createHash = await wallet.writeContract({
        address: escrow,
        abi: roomEscrowAbi,
        functionName: "createRoom",
        args: [roomIdBytes32, input.mode_index, composeHashBytes32, amount, deadline],
        chain: null,
      });
      await client.waitForTransactionReceipt({ hash: createHash });
    }

    // 3. Fund room on-chain
    const fundHash = await wallet.writeContract({
      address: escrow,
      abi: roomEscrowAbi,
      functionName: "fundRoom",
      args: [roomIdBytes32, amount],
      chain: null,
    });
    await client.waitForTransactionReceipt({ hash: fundHash });

    return { ok: true, tx_hash: fundHash, mode: "live" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "autonomousFundRoomOnChain failed" };
  }
}

/** Operator settle on SealedRoomEscrow after TEE room evaluation. */
export async function settleRoomOnChain(input: {
  room_id: string;
  recipient: string;
  clearing_amount_usdc_micro: number;
  transcript_root: string;
  report_data: string;
  morse_entry?: string;
}): Promise<TxResult> {
  if (!roomEscrowConfigured()) {
    return { ok: false, error: "Arc room escrow not configured (ROOM_ESCROW_ADDRESS and ARC_OPERATOR_KEY required)" };
  }
  try {
    const wallet = operatorWallet();
    const escrow = process.env.ROOM_ESCROW_ADDRESS!.trim() as Address;
    const recipientAddr = (/^0x[a-fA-F0-9]{40}$/.test(input.recipient)
      ? input.recipient
      : wallet.account.address) as Address;
    const rootHex = (input.transcript_root.startsWith("0x")
      ? input.transcript_root
      : `0x${input.transcript_root.padEnd(64, "0").slice(0, 64)}`) as Hex;
    const reportHex = (input.report_data.startsWith("0x")
      ? input.report_data
      : `0x${input.report_data.padEnd(64, "0").slice(0, 64)}`) as Hex;

    const hash = await wallet.writeContract({
      address: escrow,
      abi: roomEscrowAbi,
      functionName: "settleRoom",
      args: [
        runIdToBytes32(input.room_id),
        recipientAddr,
        BigInt(input.clearing_amount_usdc_micro),
        rootHex,
        reportHex,
        input.morse_entry ?? "",
      ],
      chain: null,
    });
    const client = publicClient();
    await client.waitForTransactionReceipt({ hash });
    return { ok: true, tx_hash: hash, mode: "live" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "settleRoom failed" };
  }
}

export const erc721Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
]);

const NFT_CHAIN_RPCS: Record<string, string> = {
  "arc-testnet": process.env.ARC_RPC_URL?.trim() || "https://rpc.testnet.arc.io",
  ethereum: "https://ethereum-rpc.publicnode.com",
  base: "https://mainnet.base.org",
  arbitrum: "https://arb1.arbitrum.io/rpc",
  polygon: "https://polygon-bor-rpc.publicnode.com",
};

export type NftLookupResult = {
  chain: string;
  contract: string;
  token_id: string;
  collection_name: string | null;
  symbol: string | null;
  owner: string | null;
  token_uri: string | null;
  name: string | null;
  description: string | null;
  image_url: string | null;
};

function resolveNftUri(uri: string): string {
  if (uri.startsWith("ipfs://")) {
    return `https://ipfs.io/ipfs/${uri.slice("ipfs://".length).replace(/^ipfs\//, "")}`;
  }
  return uri;
}

/** Live on-chain ERC-721 verification and metadata resolution for private NFT auctions. */
export async function lookupOnChainNft(input: {
  contract: string;
  tokenId: string;
  chain?: string;
}): Promise<NftLookupResult> {
  const contract = input.contract.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(contract)) {
    throw new Error("Invalid ERC-721 contract address");
  }
  const tokenIdStr = input.tokenId.trim();
  if (!/^\d+$/.test(tokenIdStr)) {
    throw new Error("token_id must be a non-negative integer");
  }
  const chain = (input.chain || "arc-testnet").toLowerCase();
  const rpc = NFT_CHAIN_RPCS[chain];
  if (!rpc) {
    throw new Error(`Unsupported chain "${chain}". Supported: ${Object.keys(NFT_CHAIN_RPCS).join(", ")}`);
  }

  const client = createPublicClient({ transport: http(rpc) });
  const addr = contract as Address;
  const tid = BigInt(tokenIdStr);

  const [collectionName, symbol, owner, tokenUri] = await Promise.all([
    client.readContract({ address: addr, abi: erc721Abi, functionName: "name" }).catch(() => null),
    client.readContract({ address: addr, abi: erc721Abi, functionName: "symbol" }).catch(() => null),
    client.readContract({ address: addr, abi: erc721Abi, functionName: "ownerOf", args: [tid] }).catch(() => null),
    client.readContract({ address: addr, abi: erc721Abi, functionName: "tokenURI", args: [tid] }).catch(() => null),
  ]);

  let name: string | null = null;
  let description: string | null = null;
  let imageUrl: string | null = null;

  if (tokenUri) {
    try {
      let meta: { name?: string; description?: string; image?: string; image_url?: string } | null = null;
      if (tokenUri.startsWith("data:application/json;base64,")) {
        const raw = Buffer.from(tokenUri.slice("data:application/json;base64,".length), "base64").toString("utf8");
        meta = JSON.parse(raw);
      } else if (tokenUri.startsWith("data:application/json,")) {
        meta = JSON.parse(decodeURIComponent(tokenUri.slice("data:application/json,".length)));
      } else {
        const res = await fetch(resolveNftUri(tokenUri), { signal: AbortSignal.timeout(8000) });
        if (res.ok) meta = (await res.json()) as typeof meta;
      }
      if (meta) {
        name = meta.name ?? null;
        description = meta.description ?? null;
        const img = meta.image || meta.image_url;
        imageUrl = img ? resolveNftUri(img) : null;
      }
    } catch {
      // Metadata fetch optional
    }
  }

  return {
    chain,
    contract,
    token_id: tokenIdStr,
    collection_name: collectionName,
    symbol,
    owner,
    token_uri: tokenUri,
    name,
    description,
    image_url: imageUrl,
  };
}

export function paymentConfigPublic() {
  return {
    chain_id: ARC_TESTNET.id,
    rpc_url: rpcUrl(),
    usdc: process.env.ARC_USDC_TOKEN_ADDRESS?.trim() || ARC_USDC,
    run_escrow: process.env.RUN_ESCROW_ADDRESS?.trim() || null,
    room_escrow: process.env.ROOM_ESCROW_ADDRESS?.trim() || null,
    agent_registry: process.env.AGENT_REGISTRY_ADDRESS?.trim() || null,
    mode: escrowConfigured() ? "live" : "unconfigured",
    explorer: ARC_TESTNET.blockExplorers.default.url,
  };
}
