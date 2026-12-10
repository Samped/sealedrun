import { createPublicClient, createWalletClient, custom, http, parseAbi, type Address, type Hex } from "viem";

export const ARC_CHAIN_ID = Number(process.env.NEXT_PUBLIC_ARC_CHAIN_ID || 5042002);
export const ARC_RPC = process.env.NEXT_PUBLIC_ARC_RPC_URL || "https://rpc.testnet.arc.io";
export const ARC_USDC = (process.env.NEXT_PUBLIC_ARC_USDC_ADDRESS ||
  "0x3600000000000000000000000000000000000000") as Address;

export const arcChain = {
  id: ARC_CHAIN_ID,
  name: "Arc Testnet",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: [ARC_RPC] } },
  blockExplorers: {
    default: { name: "Arc Explorer", url: "https://explorer.testnet.arc.io" },
  },
} as const;

export const escrowAbi = parseAbi([
  "function fundRun(bytes32 runId, uint256 agentId, uint96 amount)",
  "function getEscrow(bytes32 runId) view returns ((address payer, uint256 agentId, uint96 amount, uint8 status))",
]);

export const erc20Abi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
]);

export function publicClient() {
  return createPublicClient({ chain: arcChain, transport: http(ARC_RPC) });
}

export async function ensureArcNetwork() {
  const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) throw new Error("No wallet found");
  const hexId = `0x${ARC_CHAIN_ID.toString(16)}`;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
  } catch {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: hexId,
          chainName: "Arc Testnet",
          nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
          rpcUrls: [ARC_RPC],
          blockExplorerUrls: ["https://explorer.testnet.arc.io"],
        },
      ],
    });
  }
}

export async function connectWallet(): Promise<Address> {
  const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) throw new Error("Install a browser wallet to pay on Arc");
  await ensureArcNetwork();
  const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts?.[0]) throw new Error("No account");
  return accounts[0] as Address;
}

export async function fundRunOnChain(input: {
  escrow: Address;
  runIdBytes32: Hex;
  agentId: bigint;
  amount: bigint;
}): Promise<Hex> {
  const eth = (window as unknown as { ethereum: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  await ensureArcNetwork();
  const [account] = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  const wallet = createWalletClient({
    account: account as Address,
    chain: arcChain,
    transport: custom(eth as never),
  });
  const client = publicClient();

  const allowance = await client.readContract({
    address: ARC_USDC,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account as Address, input.escrow],
  });
  if (allowance < input.amount) {
    const approveHash = await wallet.writeContract({
      address: ARC_USDC,
      abi: erc20Abi,
      functionName: "approve",
      args: [input.escrow, input.amount],
      chain: arcChain,
      account: account as Address,
    });
    await client.waitForTransactionReceipt({ hash: approveHash });
  }

  const hash = await wallet.writeContract({
    address: input.escrow,
    abi: escrowAbi,
    functionName: "fundRun",
    args: [input.runIdBytes32, input.agentId, input.amount],
    chain: arcChain,
    account: account as Address,
  });
  await client.waitForTransactionReceipt({ hash });
  return hash;
}
