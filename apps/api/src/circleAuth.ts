import { randomUUID } from "node:crypto";

export function getCircleAppId(): string {
  return (process.env.NEXT_PUBLIC_CIRCLE_APP_ID || process.env.CIRCLE_APP_ID || "").trim();
}

export function isCircleUserAuthConfigured(): boolean {
  return Boolean(process.env.CIRCLE_API_KEY?.trim() && getCircleAppId());
}

function circleApiBase(): string {
  return (process.env.CIRCLE_API_BASE || "https://api.circle.com").replace(/\/$/, "");
}

async function circleFetch(path: string, init?: RequestInit) {
  const apiKey = process.env.CIRCLE_API_KEY?.trim();
  if (!apiKey) throw new Error("CIRCLE_API_KEY missing");
  const res = await fetch(`${circleApiBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  const body = (await res.json().catch(() => ({}))) as {
    message?: string;
    code?: number;
    data?: unknown;
  };
  if (!res.ok) {
    throw new Error(body.message || `Circle API ${res.status}`);
  }
  return body;
}

/** Request Circle email OTP tokens for the Web SDK verifyOtp() flow. */
export async function requestCircleEmailToken(input: { email: string; deviceId: string }) {
  if (!isCircleUserAuthConfigured()) {
    throw new Error("Circle user auth is not configured");
  }
  const email = input.email.trim().toLowerCase();
  const deviceId = input.deviceId.trim();
  if (!email.includes("@")) throw new Error("Valid email required");
  if (!deviceId || deviceId.length < 8) throw new Error("Valid Circle deviceId required");

  const res = await circleFetch("/v1/w3s/users/email/token", {
    method: "POST",
    body: JSON.stringify({
      idempotencyKey: randomUUID(),
      deviceId,
      email,
    }),
  });

  const data = res.data as {
    deviceToken?: string;
    deviceEncryptionKey?: string;
    otpToken?: string;
  };
  if (!data?.deviceToken || !data?.deviceEncryptionKey || !data?.otpToken) {
    throw new Error("Circle email token response incomplete");
  }

  return {
    mode: "circle" as const,
    appId: getCircleAppId(),
    email,
    deviceToken: data.deviceToken,
    deviceEncryptionKey: data.deviceEncryptionKey,
    otpToken: data.otpToken,
  };
}

export function authConfigPublic() {
  const configured = isCircleUserAuthConfigured();
  return {
    circle: configured,
    app_id: configured ? getCircleAppId() : null,
    mode: configured ? ("circle" as const) : ("unconfigured" as const),
  };
}

export type CircleWalletInfo = {
  id: string;
  address: string;
  blockchain: string;
  state?: string;
};

/** Fetch the Circle User-Controlled wallets belonging to the authenticated email's userToken. */
export async function fetchCircleUserWallets(userToken: string): Promise<CircleWalletInfo[]> {
  if (!isCircleUserAuthConfigured() || !userToken?.trim()) return [];
  const res = await circleFetch("/v1/w3s/wallets", {
    method: "GET",
    headers: { "X-User-Token": userToken.trim() },
  });
  const data = res.data as { wallets?: CircleWalletInfo[] } | undefined;
  return data?.wallets ?? [];
}

/** Create a Circle user initialization challenge for Arc Testnet if the user has no wallet yet. */
export async function createCircleWalletChallenge(userToken: string): Promise<{
  challengeId: string;
} | null> {
  if (!isCircleUserAuthConfigured() || !userToken?.trim()) return null;
  const res = await circleFetch("/v1/w3s/user/initialize", {
    method: "POST",
    headers: { "X-User-Token": userToken.trim() },
    body: JSON.stringify({
      idempotencyKey: randomUUID(),
      accountType: "SCA",
      blockchains: [process.env.ARC_CHAIN || "ARC-TESTNET"],
    }),
  });
  const data = res.data as { challengeId?: string } | undefined;
  return data?.challengeId ? { challengeId: data.challengeId } : null;
}

/** Create a Circle User-Controlled Wallet contract execution challenge (approve / fundRun / fundRoom). */
export async function createCircleContractExecutionChallenge(input: {
  userToken: string;
  walletId: string;
  contractAddress: string;
  abiFunctionSignature: string;
  abiParameters: (string | number)[];
}): Promise<{ challengeId: string }> {
  if (!isCircleUserAuthConfigured() || !input.userToken?.trim()) {
    throw new Error("Circle user session not available — sign in again with Circle Email OTP");
  }
  const res = await circleFetch("/v1/w3s/user/transactions/contractExecution", {
    method: "POST",
    headers: { "X-User-Token": input.userToken.trim() },
    body: JSON.stringify({
      idempotencyKey: randomUUID(),
      walletId: input.walletId,
      contractAddress: input.contractAddress,
      abiFunctionSignature: input.abiFunctionSignature,
      abiParameters: input.abiParameters,
      feeLevel: "MEDIUM",
    }),
  });
  const data = res.data as { challengeId?: string } | undefined;
  if (!data?.challengeId) {
    throw new Error("Circle did not return a contract execution challengeId");
  }
  return { challengeId: data.challengeId };
}
