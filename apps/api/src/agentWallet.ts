import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { initiateDeveloperControlledWalletsClient } = require("@circle-fin/developer-controlled-wallets") as typeof import("@circle-fin/developer-controlled-wallets");
import {
  ARC_USDC,
  readRoomEscrowStatus,
  readUsdcBalance,
  runIdToBytes32,
  type TxResult,
} from "@sealedrun/arc";
import { prisma } from "./db.js";

function getCircleDevClient() {
  const apiKey = process.env.CIRCLE_API_KEY?.trim();
  const entitySecret = process.env.CIRCLE_ENTITY_SECRET?.trim();
  if (!apiKey || !entitySecret) {
    throw new Error("CIRCLE_API_KEY and CIRCLE_ENTITY_SECRET are required for Circle Agent Wallets");
  }
  return initiateDeveloperControlledWalletsClient({ apiKey, entitySecret });
}

async function getOrCreateWalletSetId(
  client: ReturnType<typeof getCircleDevClient>,
): Promise<string> {
  const fromEnv = process.env.CIRCLE_WALLET_SET_ID?.trim();
  if (fromEnv) return fromEnv;
  const sets = await client.listWalletSets({});
  const existing = sets.data?.walletSets?.[0]?.id;
  if (existing) return existing;
  const created = await client.createWalletSet({ name: "SealedRun Agent Wallets" });
  const id = created.data?.walletSet?.id;
  if (!id) throw new Error("Failed to create Circle Wallet Set");
  return id;
}

/**
 * Ensure every signed-in user has their own Circle Developer-Controlled Agent Wallet on ARC-TESTNET.
 * Zero popups: Circle signs transactions autonomously via CIRCLE_ENTITY_SECRET.
 */
export async function ensureUserAgentWallet(userId: string): Promise<{
  walletId: string;
  address: string;
}> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error("User not found");

  if (
    user.agentWalletAddress &&
    user.agentWalletKeyEnc?.startsWith("circle-dev:")
  ) {
    return {
      walletId: user.agentWalletKeyEnc.slice("circle-dev:".length),
      address: user.agentWalletAddress,
    };
  }

  const client = getCircleDevClient();
  const walletSetId = await getOrCreateWalletSetId(client);
  const created = await client.createWallets({
    blockchains: ["ARC-TESTNET"],
    count: 1,
    walletSetId,
    accountType: "EOA",
  });
  const wallet = created.data?.wallets?.[0];
  if (!wallet?.id || !wallet?.address) {
    throw new Error("Circle failed to create ARC-TESTNET agent wallet");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      agentWalletAddress: wallet.address,
      agentWalletKeyEnc: `circle-dev:${wallet.id}`,
      circleWalletId: wallet.id,
      walletAddress: wallet.address,
    },
  });

  return {
    walletId: wallet.id,
    address: wallet.address,
  };
}

/** Execute a smart-contract call from a user's Circle Developer-Controlled Wallet and wait for confirmation. */
async function execCircleContract(input: {
  walletId: string;
  contractAddress: string;
  abiFunctionSignature: string;
  abiParameters: string[];
}): Promise<string> {
  const client = getCircleDevClient();
  const txRes = await client.createContractExecutionTransaction({
    walletId: input.walletId,
    contractAddress: input.contractAddress,
    abiFunctionSignature: input.abiFunctionSignature,
    abiParameters: input.abiParameters,
    fee: { type: "level", config: { feeLevel: "MEDIUM" } },
  });
  const txId = txRes.data?.id;
  if (!txId) throw new Error("Circle contract execution did not return a transaction ID");

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const check = await client.getTransaction({ id: txId });
    const tx = check.data?.transaction;
    if (!tx) continue;
    if (tx.state === "COMPLETE" || tx.state === "CONFIRMED") {
      return tx.txHash || `circle-tx:${txId}`;
    }
    if (tx.state === "FAILED" || tx.state === "DENIED" || tx.state === "CANCELLED") {
      throw new Error(
        `Circle transaction ${tx.state}: ${tx.errorReason || tx.errorDetails || txId}`,
      );
    }
  }
  throw new Error(`Circle transaction ${txId} timed out waiting for confirmation`);
}

/** Autonomous Circle Agent Wallet funding for RunEscrow (zero popups). */
export async function circleAutonomousFundRun(input: {
  userId: string;
  runId: string;
  onChainAgentId: number;
  amountUsdcMicro: number;
}): Promise<TxResult> {
  const escrow = process.env.RUN_ESCROW_ADDRESS?.trim();
  if (!escrow) {
    return { ok: false, error: "RUN_ESCROW_ADDRESS not configured" };
  }
  try {
    const wallet = await ensureUserAgentWallet(input.userId);
    const amount = BigInt(input.amountUsdcMicro);
    const bal = await readUsdcBalance(wallet.address);
    if (bal < amount) {
      return {
        ok: false,
        error: `Insufficient USDC in your Circle Agent Wallet (${wallet.address}). Balance: $${(Number(bal) / 1e6).toFixed(2)}, required: $${(Number(amount) / 1e6).toFixed(2)}. Fund it at faucet.circle.com.`,
      };
    }

    const usdcAddr = process.env.ARC_USDC_TOKEN_ADDRESS?.trim() || ARC_USDC;
    const approveAmount = amount > 100_000_000n ? amount : 100_000_000n;
    await execCircleContract({
      walletId: wallet.walletId,
      contractAddress: usdcAddr,
      abiFunctionSignature: "approve(address,uint256)",
      abiParameters: [escrow, approveAmount.toString()],
    });

    const txHash = await execCircleContract({
      walletId: wallet.walletId,
      contractAddress: escrow,
      abiFunctionSignature: "fundRun(bytes32,uint256,uint96)",
      abiParameters: [
        runIdToBytes32(input.runId),
        String(input.onChainAgentId),
        amount.toString(),
      ],
    });
    return { ok: true, tx_hash: txHash, mode: "live" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Circle run funding failed" };
  }
}

/** Autonomous Circle Agent Wallet funding for SealedRoomEscrow (zero popups). */
export async function circleAutonomousFundRoom(input: {
  userId: string;
  roomId: string;
  modeIndex: number;
  composeHash: string;
  amountUsdcMicro: number;
}): Promise<TxResult> {
  const escrow = process.env.ROOM_ESCROW_ADDRESS?.trim();
  if (!escrow) {
    return { ok: false, error: "ROOM_ESCROW_ADDRESS not configured" };
  }
  try {
    const wallet = await ensureUserAgentWallet(input.userId);
    const amount = BigInt(input.amountUsdcMicro);
    const bal = await readUsdcBalance(wallet.address);
    if (bal < amount) {
      return {
        ok: false,
        error: `Insufficient USDC in your Circle Agent Wallet (${wallet.address}). Balance: $${(Number(bal) / 1e6).toFixed(2)}, required: $${(Number(amount) / 1e6).toFixed(2)}. Fund it at faucet.circle.com.`,
      };
    }

    const usdcAddr = process.env.ARC_USDC_TOKEN_ADDRESS?.trim() || ARC_USDC;
    const approveAmount = amount > 100_000_000n ? amount : 100_000_000n;
    await execCircleContract({
      walletId: wallet.walletId,
      contractAddress: usdcAddr,
      abiFunctionSignature: "approve(address,uint256)",
      abiParameters: [escrow, approveAmount.toString()],
    });

    const roomIdBytes32 = runIdToBytes32(input.roomId);
    const composeHashBytes32 = runIdToBytes32(input.composeHash);
    const deadlineSec = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;

    const current = await readRoomEscrowStatus(input.roomId);
    if (current.status === "funded" || current.status === "settled") {
      return { ok: true, tx_hash: `onchain-room:${input.roomId}`, mode: "live" };
    }
    if (current.status === "none") {
      await execCircleContract({
        walletId: wallet.walletId,
        contractAddress: escrow,
        abiFunctionSignature: "createRoom(bytes32,uint8,bytes32,uint96,uint64)",
        abiParameters: [
          roomIdBytes32,
          String(input.modeIndex),
          composeHashBytes32,
          amount.toString(),
          String(deadlineSec),
        ],
      });
    }

    const txHash = await execCircleContract({
      walletId: wallet.walletId,
      contractAddress: escrow,
      abiFunctionSignature: "fundRoom(bytes32,uint96)",
      abiParameters: [roomIdBytes32, amount.toString()],
    });
    return { ok: true, tx_hash: txHash, mode: "live" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Circle room funding failed" };
  }
}
